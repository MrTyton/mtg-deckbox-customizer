import { useMemo } from 'react';
import { AlertTriangle, ClipboardPaste, Copy, Download, Layers, Loader2, Plus, ShieldCheck } from 'lucide-react';
import { Swatch, materialClass, resolveFilament } from './SwatchPicker';
import { checkMeshWatertight } from '../engine';
import type { PaintedDeckboxResult } from '../engine';

interface HeaderBarProps {
  result: PaintedDeckboxResult | null;
  busy: boolean;
  exporting: boolean;
  onExport: () => void;
  selectedBatchCount: number;
  savedCount: number;
  batchOpen: boolean;
  onAddToBatch: () => void;
  onToggleBatch: () => void;
  onCopyCode: () => void;
  onOpenImport: () => void;
}

export default function HeaderBar({
  result,
  busy,
  exporting,
  onExport,
  selectedBatchCount,
  savedCount,
  batchOpen,
  onAddToBatch,
  onToggleBatch,
  onCopyCode,
  onOpenImport,
}: HeaderBarProps) {
  const pills = useMemo(() => {
    if (!result) return [];
    const seen = new Set<string>();
    const out: ReturnType<typeof resolveFilament>[] = [];
    for (const hex of result.palette) {
      const f = resolveFilament(hex);
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      out.push(f);
    }
    return out;
  }, [result]);

  const mesh = useMemo(() => {
    if (!result) return null;
    try {
      return checkMeshWatertight(result.lid);
    } catch {
      return null;
    }
  }, [result]);

  const tris = result ? result.stats.baseTriangles + result.stats.lidPaintedTriangles + result.stats.latchTriangles : 0;
  const colors = result ? result.stats.uniqueColors || result.palette.length : 0;
  const ok = !!mesh && mesh.watertight && mesh.components === 1;

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-logo" aria-hidden>
          <span />
          <span />
          <span />
        </div>
        <div className="brand-text">
          <h1>MTG Deckbox Customizer</h1>
          <p>Bambu Lab PLA · multicolor .3mf configurator</p>
        </div>
      </div>

      <div className="topbar-mid">
        <div className="filament-pills" aria-label="Filaments used in export">
          {pills.map((f) => (
            <span key={f.id} className="filament-pill" title={`${f.brand} ${f.material} ${f.name} ${f.hex}`}>
              <Swatch hex={f.hex} size={14} />
              <span className="fp-name">{f.name}</span>
              <span className={`mat-badge tiny ${materialClass(f.material)}`}>{f.material}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="topbar-end">
        {result && (
          <span className={`stats-badge${ok ? ' ok' : ' warn'}`} title="Geometry check of the lid mesh">
            {ok ? <ShieldCheck size={14} /> : <AlertTriangle size={14} />}
            {ok ? 'Single-body watertight' : mesh ? `Lid: ${mesh.boundaryEdges} open edges` : 'Mesh check unavailable'}
            {' · '}
            {tris.toLocaleString()} tris · {colors} colors
          </span>
        )}
        <button type="button" className="btn compact-btn" onClick={onCopyCode} title="Copy shareable box code">
          <Copy size={14} />
          Copy Code
        </button>
        <button type="button" className="btn compact-btn" onClick={onOpenImport} title="Import one or more share codes">
          <ClipboardPaste size={14} />
          Import Code
        </button>
        {savedCount > 0 && (
          <button type="button" className={`btn batch-toggle${batchOpen ? ' active' : ''}`} onClick={onToggleBatch}>
            <Layers size={15} />
            Batch ({selectedBatchCount}/{savedCount})
          </button>
        )}
        <button type="button" className="btn add-batch-btn" disabled={!result || busy} onClick={onAddToBatch}>
          <Plus size={15} />
          Add to Batch
        </button>
        <button type="button" className="btn primary export-btn" disabled={!result || busy || exporting} onClick={onExport}>
          {exporting || busy ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
          Export .3mf
        </button>
      </div>
    </header>
  );
}
