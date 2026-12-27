import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import ControlsPanel from './components/ControlsPanel';
import DeckboxViewport from './components/DeckboxViewport';
import HeaderBar from './components/HeaderBar';
import BatchPanel from './components/BatchPanel';
import ImportCodeModal from './components/ImportCodeModal';
import {
  boxExportLabel,
  boxLabel,
  buildChecklist,
  buildManifestCsv,
  buildPackingListHtml,
  buildRunSetupText,
  cloneConfig,
  collectColors,
} from './components/batchUtils';
import {
  configsMatch,
  createSavedBoxEntry,
  loadSavedBoxes,
  saveSavedBoxes,
} from './data/savedBoxes';
import type { SavedDeckbox, SerializableDeckboxConfig } from './data/savedBoxes';
import { encodeBatchCode, encodeBoxCode } from './data/orderCode';
import type { ScryfallCardSummary } from './data/scryfall';
import { renderBatchSummaryPng } from './components/batchSummaryImage';
import type { SummaryItem } from './components/batchSummaryImage';
import { loadDeckboxModel } from './data/models';
import { FONT_OPTIONS, loadFont } from './data/fonts';
import { createManaSymbolSpec } from './data/mana-symbols';
import {
  exportBatchBundle,
  exportBatchGeometryOnly3MF,
  exportColorRunsBundle,
  exportGeometryOnly3MF,
  imprintDeckbox,
  packColorRuns,
} from './engine';
import type {
  BatchExportEntry,
  ColorRunBundleInput,
  DeckboxConfig,
  DeckboxModelData,
  DeckboxModelId,
  PaintedDeckboxResult,
} from './engine';

type Font = Awaited<ReturnType<typeof loadFont>>;

const BLACK = '#000000';
const MAGENTA = '#EC008C';

const DEFAULT_CONFIG: DeckboxConfig = {
  modelId: 'snapbox-one',
  caseColor: BLACK,
  lidColor: BLACK,
  claspColor: MAGENTA,
  text: 'Urza, Chief Artificer',
  textColor: MAGENTA,
  fontId: FONT_OPTIONS.some((f) => f.id === 'beleren-bold') ? 'beleren-bold' : FONT_OPTIONS[0].id,
  fontSizeMm: 9,
  autoFitText: true,
  singleLineText: false,
  flipLid180: false,
  symbols: [createManaSymbolSpec('W'), createManaSymbolSpec('U'), createManaSymbolSpec('B')],
  symbolLayout: 'inverted-triangle',
  symbolDiameterMm: 16,
  symbolGapMm: 1.5,
  symbolSide: 'left',
};

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function sanitizeName(text: string): string {
  const s = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 _-]+/g, '')
    .trim()
    .replace(/\s+/g, '-');
  return s || 'deckbox';
}

function downloadBytes(bytes: Uint8Array, filename: string, mime: string) {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function App() {
  const [config, setConfig] = useState<DeckboxConfig>(DEFAULT_CONFIG);
  const [lidLinked, setLidLinked] = useState(true);
  const [customFontName, setCustomFontName] = useState<string | null>(null);

  const [model, setModel] = useState<DeckboxModelData | null>(null);
  const [modelLoading, setModelLoading] = useState(true);
  const [result, setResult] = useState<PaintedDeckboxResult | null>(null);
  const [imprinting, setImprinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [errorDismissed, setErrorDismissed] = useState(false);
  const [savedBoxes, setSavedBoxes] = useState<SavedDeckbox[]>(() => loadSavedBoxes());
  const [selectedBatchIds, setSelectedBatchIds] = useState<Set<string>>(() => new Set(savedBoxes.map((b) => b.id)));
  const [batchOpen, setBatchOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);

  const customFontBuffersById = useRef(new Map<string, ArrayBuffer>());

  useEffect(() => {
    saveSavedBoxes(savedBoxes);
  }, [savedBoxes]);

  const modelCache = useRef(new Map<DeckboxModelId, DeckboxModelData>());
  const fontCache = useRef(new Map<string, Promise<Font>>());
  const customFontCache = useRef(new WeakMap<ArrayBuffer, Promise<Font>>());
  const toastTimer = useRef<number | undefined>(undefined);

  const patch = useCallback((p: Partial<DeckboxConfig>) => setConfig((c) => ({ ...c, ...p })), []);

  // ---- load model when the selection changes ----
  useEffect(() => {
    let cancelled = false;
    const cached = modelCache.current.get(config.modelId);
    if (cached) {
      setModel(cached);
      setModelLoading(false);
      return;
    }
    setModelLoading(true);
    loadDeckboxModel(config.modelId)
      .then((m) => {
        if (cancelled) return;
        modelCache.current.set(config.modelId, m);
        setModel(m);
        setModelLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setModelLoading(false);
        setError(`Could not load model: ${errMsg(e)}`);
        setErrorDismissed(false);
      });
    return () => {
      cancelled = true;
    };
  }, [config.modelId]);

  const getFont = useCallback((fontId: string, buffer?: ArrayBuffer): Promise<Font> => {
    if (buffer) {
      let p = customFontCache.current.get(buffer);
      if (!p) {
        p = loadFont(fontId, buffer);
        customFontCache.current.set(buffer, p);
      }
      return p;
    }
    let p = fontCache.current.get(fontId);
    if (!p) {
      p = loadFont(fontId);
      p.catch(() => fontCache.current.delete(fontId));
      fontCache.current.set(fontId, p);
    }
    return p;
  }, []);

  // ---- debounced imprint ----
  useEffect(() => {
    if (!model || model.id !== config.modelId) return;
    let cancelled = false;
    setImprinting(true);
    const timer = window.setTimeout(async () => {
      try {
        const font = await getFont(config.fontId, config.fontId === 'custom' ? config.customFontBuffer : undefined);
        if (cancelled) return;
        // let the spinner paint before the (synchronous) geometry work
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        if (cancelled) return;
        const res = imprintDeckbox(model, config, font);
        if (cancelled) return;
        setResult(res);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        console.error(e);
        setError(`Imprinting failed: ${errMsg(e)}`);
        setErrorDismissed(false);
      } finally {
        if (!cancelled) setImprinting(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [model, config, getFont]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const handleUploadFont = useCallback(
    async (file: File) => {
      try {
        const buf = await file.arrayBuffer();
        await getFont('custom', buf); // validate eagerly
        setCustomFontName(file.name.replace(/\.(ttf|otf)$/i, ''));
        setConfig((c) => ({ ...c, fontId: 'custom', customFontBuffer: buf }));
        setError(null);
      } catch (e) {
        setError(`Could not read font "${file.name}": ${errMsg(e)}`);
        setErrorDismissed(false);
      }
    },
    [getFont],
  );

  const handleExport = useCallback(() => {
    if (!result) return;
    setExporting(true);
    try {
      const name = sanitizeName(config.text);
      const bytes = exportGeometryOnly3MF(result, name);
      downloadBytes(bytes, `${name}.3mf`, 'model/3mf');
      // Auto-save exported box if not already present with identical config
      const candidate = createSavedBoxEntry(config, customFontName, collectColors(config));
      const alreadySaved = savedBoxes.some((b) => configsMatch(b.config, candidate.config));
      if (!alreadySaved) {
        if (config.customFontBuffer) {
          customFontBuffersById.current.set(candidate.id, config.customFontBuffer);
        }
        setSavedBoxes((prev) => [...prev, candidate]);
        setSelectedBatchIds((prev) => {
          const next = new Set(prev);
          next.add(candidate.id);
          return next;
        });
      }
      showToast(`Exported ${name}.3mf · ${(bytes.byteLength / 1024).toFixed(0)} KB`);
    } catch (e) {
      console.error(e);
      setError(`Export failed: ${errMsg(e)}`);
      setErrorDismissed(false);
    } finally {
      setExporting(false);
    }
  }, [result, config, customFontName, savedBoxes, showToast]);

  const handleSelectCard = useCallback(
    (card: ScryfallCardSummary) => {
      setConfig((c) => ({
        ...c,
        text: card.displayName,
        symbols: card.colorIdentity.map((code) => createManaSymbolSpec(code)),
        symbolLayout: card.recommendedLayout,
      }));
      showToast(`Loaded ${card.displayName}${card.presetName ? ` (${card.presetName})` : ''}`);
    },
    [showToast],
  );

  // ---- saved & batch queue ----
  const addToBatch = useCallback(() => {
    const entry = createSavedBoxEntry(config, customFontName, collectColors(config));
    if (config.customFontBuffer) {
      customFontBuffersById.current.set(entry.id, config.customFontBuffer);
    }
    setSavedBoxes((b) => [...b, entry]);
    setSelectedBatchIds((prev) => {
      const next = new Set(prev);
      next.add(entry.id);
      return next;
    });
    setBatchOpen(true);
    showToast('Saved & added to batch');
  }, [config, customFontName, showToast]);

  const toggleSelectBatch = useCallback((id: string) => {
    setSelectedBatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectAllBatch = useCallback(() => {
    setSelectedBatchIds(new Set(savedBoxes.map((b) => b.id)));
  }, [savedBoxes]);

  const selectNoneBatch = useCallback(() => {
    setSelectedBatchIds(new Set());
  }, []);

  const loadFromBatch = useCallback(
    (id: string) => {
      const item = savedBoxes.find((b) => b.id === id);
      if (!item) return;
      const cfg = cloneConfig(item.config);
      const memBuf = customFontBuffersById.current.get(item.id);
      if (cfg.fontId === 'custom') {
        if (memBuf) {
          cfg.customFontBuffer = memBuf;
          setCustomFontName(item.customFontName);
        } else {
          cfg.fontId = DEFAULT_CONFIG.fontId;
          setCustomFontName(null);
          showToast(
            item.customFontName
              ? `Loaded box (re-upload custom font "${item.customFontName}" to restore it)`
              : 'Loaded box into the editor',
          );
          setConfig(cfg);
          setLidLinked(cfg.lidColor.toUpperCase() === cfg.caseColor.toUpperCase());
          return;
        }
      } else {
        setCustomFontName(item.customFontName);
      }
      setConfig(cfg);
      setLidLinked(cfg.lidColor.toUpperCase() === cfg.caseColor.toUpperCase());
      showToast('Loaded box into the editor');
    },
    [savedBoxes, showToast],
  );

  const duplicateInBatch = useCallback((id: string) => {
    setSavedBoxes((b) => {
      const i = b.findIndex((x) => x.id === id);
      if (i < 0) return b;
      const src = b[i];
      const copy = createSavedBoxEntry(src.config, src.customFontName, [...src.colors], undefined, src.owner);
      const buf = customFontBuffersById.current.get(src.id);
      if (buf) customFontBuffersById.current.set(copy.id, buf);
      setSelectedBatchIds((prev) => {
        if (!prev.has(src.id)) return prev;
        const next = new Set(prev);
        next.add(copy.id);
        return next;
      });
      return [...b.slice(0, i + 1), copy, ...b.slice(i + 1)];
    });
  }, []);

  const removeFromBatch = useCallback((id: string) => {
    customFontBuffersById.current.delete(id);
    setSavedBoxes((b) => b.filter((x) => x.id !== id));
    setSelectedBatchIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const clearBatch = useCallback(() => {
    customFontBuffersById.current.clear();
    setSavedBoxes([]);
    setSelectedBatchIds(new Set());
    setBatchOpen(false);
  }, []);

  const getModel = useCallback(async (id: DeckboxModelId): Promise<DeckboxModelData> => {
    const cached = modelCache.current.get(id);
    if (cached) return cached;
    const m = await loadDeckboxModel(id);
    modelCache.current.set(id, m);
    return m;
  }, []);

  const runBatchExport = useCallback(
    async (kind: '3mf' | 'zip' | 'png') => {
      const items = savedBoxes.filter((b) => selectedBatchIds.has(b.id));
      if (items.length === 0 || batchProgress !== null) return;
      const yieldToUi = () => new Promise<void>((r) => window.setTimeout(r, 0));
      try {
        const entries: BatchExportEntry[] = [];
        const summaryItems: SummaryItem[] = [];
        for (let i = 0; i < items.length; i++) {
          setBatchProgress(`Exporting ${i + 1}/${items.length}…`);
          await yieldToUi();
          const item = items[i];
          const memBuf = customFontBuffersById.current.get(item.id);
          const cfg: DeckboxConfig = cloneConfig(item.config);
          if (cfg.fontId === 'custom') {
            if (memBuf) {
              cfg.customFontBuffer = memBuf;
            } else {
              cfg.fontId = DEFAULT_CONFIG.fontId;
            }
          }
          const [m, font] = await Promise.all([
            getModel(cfg.modelId),
            getFont(cfg.fontId, cfg.fontId === 'custom' ? cfg.customFontBuffer : undefined),
          ]);
          const res = imprintDeckbox(m, cfg, font);
          entries.push({ label: boxLabel(item, i), result: res });
          summaryItems.push({
            config: cfg,
            customFontName: cfg.fontId === 'custom' ? item.customFontName : null,
            result: res,
          });
        }
        const n = items.length;
        if (kind === 'png') {
          setBatchProgress('Rendering summary…');
          await yieldToUi();
          const png = await renderBatchSummaryPng(summaryItems);
          downloadBytes(png, `deckbox-batch-${n}-summary.png`, 'image/png');
          showToast(`Exported deckbox-batch-${n}-summary.png`);
        } else if (kind === '3mf') {
          setBatchProgress('Packaging…');
          await yieldToUi();
          const bytes = exportBatchGeometryOnly3MF(entries, `deckbox-batch-${n}`);
          downloadBytes(bytes, `deckbox-batch-${n}.3mf`, 'model/3mf');
          showToast(`Exported deckbox-batch-${n}.3mf (${(bytes.byteLength / 1024).toFixed(0)} KB)`);
        } else {
          setBatchProgress('Rendering summary…');
          await yieldToUi();
          const png = await renderBatchSummaryPng(summaryItems);
          setBatchProgress('Packaging…');
          await yieldToUi();
          const bytes = exportBatchBundle({
            entries,
            batchName: `deckbox-batch-${n}`,
            filamentChecklistText: buildChecklist(items),
            summaryPng: png,
          });
          downloadBytes(bytes, `deckbox-batch-${n}.zip`, 'application/zip');
          showToast(`Exported deckbox-batch-${n}.zip · ${(bytes.byteLength / 1024).toFixed(0)} KB`);
        }
      } catch (e) {
        console.error(e);
        setError(`Batch export failed: ${errMsg(e)}`);
        setErrorDismissed(false);
      } finally {
        setBatchProgress(null);
      }
    },
    [savedBoxes, selectedBatchIds, batchProgress, getModel, getFont, showToast],
  );

  const copyTextToClipboard = useCallback(async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* fallback below */
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }, []);

  const handleCopyCode = useCallback(async () => {
    try {
      const code = encodeBoxCode(config);
      const ok = await copyTextToClipboard(code);
      if (ok) showToast(`Copied box code (${code.length} chars)`);
      else showToast(`Box code ready (${code.length} chars) — clipboard blocked`);
    } catch (e) {
      setError(`Could not encode box code: ${errMsg(e)}`);
      setErrorDismissed(false);
    }
  }, [config, copyTextToClipboard, showToast]);

  const handleCopyBatchCode = useCallback(async () => {
    const items = savedBoxes.filter((b) => selectedBatchIds.has(b.id));
    if (items.length === 0) return;
    try {
      const code = encodeBatchCode(items.map((it) => cloneConfig(it.config)));
      const ok = await copyTextToClipboard(code);
      if (ok) showToast(`Copied batch code (${items.length} box${items.length === 1 ? '' : 'es'} · ${code.length} chars)`);
      else showToast(`Batch code ready (${code.length} chars) — clipboard blocked`);
    } catch (e) {
      setError(`Could not encode batch code: ${errMsg(e)}`);
      setErrorDismissed(false);
    }
  }, [savedBoxes, selectedBatchIds, copyTextToClipboard, showToast]);

  const handleImportCodes = useCallback(
    (decodedItems: Array<{ owner: string; config: SerializableDeckboxConfig }>) => {
      if (decodedItems.length === 0) return;
      const newEntries = decodedItems.map((d) =>
        createSavedBoxEntry(d.config, null, collectColors(d.config), undefined, d.owner || undefined),
      );
      setSavedBoxes((prev) => [...prev, ...newEntries]);
      setSelectedBatchIds((prev) => {
        const next = new Set(prev);
        for (const e of newEntries) next.add(e.id);
        return next;
      });
      setBatchOpen(true);
      showToast(`Imported ${newEntries.length} box${newEntries.length === 1 ? '' : 'es'} into Saved & Batch`);
    },
    [showToast],
  );

  const runColorRunsExport = useCallback(async () => {
    const items = savedBoxes.filter((b) => selectedBatchIds.has(b.id));
    if (items.length === 0 || batchProgress !== null) return;
    const yieldToUi = () => new Promise<void>((r) => window.setTimeout(r, 0));
    try {
      const packed = packColorRuns(
        items.map((it, idx) => ({
          id: it.id,
          label: boxLabel(it, idx),
          owner: it.owner,
          colors: it.colors,
          payload: { item: it, index: idx },
        })),
        9,
      );
      const bundleRuns: ColorRunBundleInput[] = [];
      const manifestRuns: Array<{ runIndex: number; colors: string[]; items: Array<{ item: SavedDeckbox; index: number }> }> = [];

      for (const run of packed) {
        const entries: BatchExportEntry[] = [];
        const summaryItems: SummaryItem[] = [];
        const runSavedItems: SavedDeckbox[] = [];
        const runPairs: Array<{ item: SavedDeckbox; index: number }> = [];

        for (let j = 0; j < run.items.length; j++) {
          setBatchProgress(`Run ${run.runIndex}/${packed.length}: Exporting ${j + 1}/${run.items.length}…`);
          await yieldToUi();
          const { item, index } = run.items[j].payload;
          runSavedItems.push(item);
          runPairs.push({ item, index });
          const memBuf = customFontBuffersById.current.get(item.id);
          const cfg: DeckboxConfig = cloneConfig(item.config);
          if (cfg.fontId === 'custom') {
            if (memBuf) cfg.customFontBuffer = memBuf;
            else cfg.fontId = DEFAULT_CONFIG.fontId;
          }
          const [m, font] = await Promise.all([
            getModel(cfg.modelId),
            getFont(cfg.fontId, cfg.fontId === 'custom' ? cfg.customFontBuffer : undefined),
          ]);
          const res = imprintDeckbox(m, cfg, font);
          entries.push({ label: boxExportLabel(item, index), result: res });
          summaryItems.push({
            config: cfg,
            customFontName: cfg.fontId === 'custom' ? item.customFontName : null,
            owner: item.owner,
            result: res,
          });
        }

        setBatchProgress(`Run ${run.runIndex}/${packed.length}: Rendering setup…`);
        await yieldToUi();
        const setupPng = await renderBatchSummaryPng(summaryItems, {
          title: `Print Run ${run.runIndex} of ${packed.length}`,
          subtitle: `${run.items.length} box${run.items.length === 1 ? '' : 'es'} · ${run.colors.length}/9 AMS Colors`,
          showSlotNumbers: true,
        });
        const setupText = buildRunSetupText(run.runIndex, packed.length, runSavedItems, run.colors);
        bundleRuns.push({
          runIndex: run.runIndex,
          colors: run.colors,
          entries,
          setupPng,
          setupText,
        });
        manifestRuns.push({ runIndex: run.runIndex, colors: run.colors, items: runPairs });
      }

      setBatchProgress('Packaging 9-color runs…');
      await yieldToUi();
      const bytes = exportColorRunsBundle({
        runs: bundleRuns,
        manifestCsv: buildManifestCsv(manifestRuns),
        packingListHtml: buildPackingListHtml(manifestRuns),
      });
      const today = new Date().toISOString().slice(0, 10);
      const filename = `deckbox-9color-runs-${today}.zip`;
      downloadBytes(bytes, filename, 'application/zip');
      showToast(`Exported ${filename} (${packed.length} run${packed.length === 1 ? '' : 's'} · ${(bytes.byteLength / 1024).toFixed(0)} KB)`);
    } catch (e) {
      console.error(e);
      setError(`9-Color Runs export failed: ${errMsg(e)}`);
      setErrorDismissed(false);
    } finally {
      setBatchProgress(null);
    }
  }, [savedBoxes, selectedBatchIds, batchProgress, getModel, getFont, showToast]);

  const selectedBatchCount = useMemo(
    () => savedBoxes.reduce((acc, b) => acc + (selectedBatchIds.has(b.id) ? 1 : 0), 0),
    [savedBoxes, selectedBatchIds],
  );

  const warnings = useMemo(() => result?.stats.warnings ?? [], [result]);
  const busy = modelLoading || imprinting;
  const banner = !errorDismissed ? error : null;

  return (
    <div className="app">
      <HeaderBar
        result={result}
        busy={busy}
        exporting={exporting}
        onExport={handleExport}
        selectedBatchCount={selectedBatchCount}
        savedCount={savedBoxes.length}
        batchOpen={batchOpen}
        onAddToBatch={addToBatch}
        onToggleBatch={() => setBatchOpen((o) => !o)}
        onCopyCode={handleCopyCode}
        onOpenImport={() => setImportOpen(true)}
      />

      {(banner || warnings.length > 0) && (
        <div className="notices">
          {banner && (
            <div className="notice error">
              <AlertTriangle size={15} />
              <span>{banner}</span>
              <button type="button" className="icon-btn" onClick={() => setErrorDismissed(true)} aria-label="Dismiss">
                <X size={14} />
              </button>
            </div>
          )}
          {warnings.slice(0, 3).map((w, i) => (
            <div key={i} className="notice warn">
              <AlertTriangle size={15} />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      <main className="layout">
        <aside className="sidebar">
          <ControlsPanel
            config={config}
            lidLinked={lidLinked}
            customFontName={customFontName}
            onChange={patch}
            onLidLinkedChange={setLidLinked}
            onUploadFont={handleUploadFont}
            onSelectCard={handleSelectCard}
          />
        </aside>
        <section className="stage">
          <div className="stage-viewport">
            <DeckboxViewport
              result={result}
              busy={busy}
              busyLabel={modelLoading ? 'Loading model…' : result ? 'Imprinting artwork…' : 'Preparing…'}
            />
          </div>
          {savedBoxes.length > 0 && (
            <BatchPanel
              items={savedBoxes}
              selectedIds={selectedBatchIds}
              open={batchOpen}
              progress={batchProgress}
              onToggle={() => setBatchOpen((o) => !o)}
              onToggleSelect={toggleSelectBatch}
              onSelectAll={selectAllBatch}
              onSelectNone={selectNoneBatch}
              onLoad={loadFromBatch}
              onDuplicate={duplicateInBatch}
              onRemove={removeFromBatch}
              onClear={clearBatch}
              onExport3mf={() => runBatchExport('3mf')}
              onExportZip={() => runBatchExport('zip')}
              onExportPng={() => runBatchExport('png')}
              onExportRuns={runColorRunsExport}
              onCopyBatchCode={handleCopyBatchCode}
            />
          )}
        </section>
      </main>

      <ImportCodeModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={handleImportCodes}
      />

      {toast && (
        <div className="toast" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
    </div>
  );
}
