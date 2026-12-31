import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Box,
  ChevronDown,
  Link2,
  Link2Off,
  Palette,
  Plus,
  Sparkles,
  Type,
  Upload,
  X,
} from 'lucide-react';
import SwatchPicker from './SwatchPicker';
import ManaIcon from './ManaIcon';
import ScryfallSearch from './ScryfallSearch';
import type { ScryfallCardSummary } from '../data/scryfall';
import { getModelMeta, resolveModelId } from '../data/models';
import { FONT_OPTIONS } from '../data/fonts';
import { MANA_SYMBOL_DEFS, createManaSymbolSpec } from '../data/mana-symbols';
import { COLOR_IDENTITY_PRESETS } from '../data/presets';
import type { BoxSeries, CaseSlotType, DeckboxConfig, ManaCode, SymbolLayout } from '../engine';

interface ControlsPanelProps {
  config: DeckboxConfig;
  lidLinked: boolean;
  customFontName: string | null;
  disabled?: boolean;
  onChange: (patch: Partial<DeckboxConfig>) => void;
  onLidLinkedChange: (linked: boolean) => void;
  onUploadFont: (file: File) => void;
  onSelectCard: (card: ScryfallCardSummary) => void;
}

/** FONT_OPTIONS grouped by category, preserving first-appearance order. */
const FONT_GROUPS: Array<[string, typeof FONT_OPTIONS]> = (() => {
  const map = new Map<string, typeof FONT_OPTIONS>();
  for (const f of FONT_OPTIONS) {
    const cat = f.category || 'Fonts';
    const arr = map.get(cat) ?? [];
    arr.push(f);
    map.set(cat, arr);
  }
  return Array.from(map.entries());
})();

const MANA_CODES: ManaCode[] = ['W', 'U', 'B', 'R', 'G', 'C'];
const MAX_SYMBOLS = 6;

const LAYOUTS: Array<{ id: SymbolLayout; label: string; glyph: ReactNode }> = [
  { id: 'inverted-triangle', label: 'Inverted Triangle', glyph: <LayoutGlyph dots={[[0.25, 0.3], [0.75, 0.3], [0.5, 0.75]]} /> },
  { id: 'triangle', label: 'Triangle', glyph: <LayoutGlyph dots={[[0.5, 0.25], [0.25, 0.72], [0.75, 0.72]]} /> },
  { id: 'row', label: 'Row', glyph: <LayoutGlyph dots={[[0.17, 0.5], [0.5, 0.5], [0.83, 0.5]]} /> },
  { id: 'column', label: 'Column', glyph: <LayoutGlyph dots={[[0.5, 0.17], [0.5, 0.5], [0.5, 0.83]]} /> },
];

function LayoutGlyph({ dots }: { dots: Array<[number, number]> }) {
  return (
    <svg width="22" height="22" viewBox="0 0 1 1" aria-hidden>
      {dots.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="0.15" fill="currentColor" />
      ))}
    </svg>
  );
}

function Section({
  title,
  icon,
  children,
  defaultOpen = true,
  aside,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  aside?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`card section${open ? ' open' : ''}`}>
      <header className="section-head" onClick={() => setOpen((o) => !o)}>
        <span className="section-icon">{icon}</span>
        <h2>{title}</h2>
        {aside && (
          <span className="section-aside" onClick={(e) => e.stopPropagation()}>
            {aside}
          </span>
        )}
        <ChevronDown size={16} className="section-caret" />
      </header>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  unit = 'mm',
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <label className={`slider${disabled ? ' disabled' : ''}`}>
      <span className="slider-head">
        <span className="field-label">{label}</span>
        <span className="slider-value">
          {value.toFixed(step < 1 ? 1 : 0)} {unit}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </label>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-track">
        <span className="toggle-thumb" />
      </span>
      <span className="toggle-label">{label}</span>
    </label>
  );
}

const SERIES_CARDS: Array<{ id: BoxSeries; title: string; desc: string }> = [
  { id: 'one', title: 'SnapBox One', desc: 'Standard single-row snap-latch deck box.' },
  { id: 'pro', title: 'SnapBox Pro', desc: 'Pro deck box with token compartment.' },
];

const CASE_SLOTS: Array<{ id: CaseSlotType; label: string }> = [
  { id: 'gamegenic', label: 'Gamegenic' },
  { id: 'toploader', label: 'Toploader' },
  { id: 'none', label: 'None' },
];

const PRESET_GROUPS: Array<{ id: string; label: string }> = [
  { id: 'Mono', label: 'Mono' },
  { id: 'Guild', label: 'Guilds' },
  { id: 'Shard', label: 'Shards' },
  { id: 'Wedge', label: 'Wedges' },
  { id: 'Five Color', label: '5-Color' },
];

export default function ControlsPanel({
  config,
  lidLinked,
  customFontName,
  disabled,
  onChange,
  onLidLinkedChange,
  onUploadFont,
  onSelectCard,
}: ControlsPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [presetGroup, setPresetGroup] = useState<string>('Shard');
  const [expanded, setExpanded] = useState<number | null>(null);

  const symbols = config.symbols;
  const modelMeta = getModelMeta(config.modelId);
  const series: BoxSeries = modelMeta?.series ?? 'one';
  const caseSlot: CaseSlotType = modelMeta?.caseSlot ?? 'gamegenic';
  const codesKey = symbols.map((s) => s.code).join('');
  const activePreset = COLOR_IDENTITY_PRESETS.find((p) => p.codes.join('') === codesKey);

  const setSymbols = (next: DeckboxConfig['symbols']) => onChange({ symbols: next });
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= symbols.length) return;
    const next = symbols.slice();
    [next[i], next[j]] = [next[j], next[i]];
    setSymbols(next);
    setExpanded((e) => (e === i ? j : e === j ? i : e));
  };

  return (
    <div className={`controls${disabled ? ' is-disabled' : ''}`}>
      {/* ---- Model ---- */}
      <Section title="Deckbox Model" icon={<Box size={16} />}>
        <div className="model-cards">
          {SERIES_CARDS.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`model-card${series === m.id ? ' selected' : ''}`}
              onClick={() => onChange({ modelId: resolveModelId(m.id, caseSlot) })}
            >
              <span className="model-card-title">{m.title}</span>
              <span className="model-card-desc">{m.desc}</span>
            </button>
          ))}
        </div>
        <div className="case-slot">
          <span className="field-label strong">Commander Case</span>
          <div className="segmented">
            {CASE_SLOTS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={caseSlot === s.id ? 'active' : ''}
                onClick={() => onChange({ modelId: resolveModelId(series, s.id) })}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </Section>

      {/* ---- Colors ---- */}
      <Section title="Box Colors" icon={<Palette size={16} />}>
        <div className="field-stack">
          <div className="field-row-head">
            <span className="field-label strong">{lidLinked ? 'Case (Base + Lid)' : 'Base'}</span>
            <button
              type="button"
              className={`chip-btn${lidLinked ? ' on' : ''}`}
              onClick={() => {
                const linked = !lidLinked;
                onLidLinkedChange(linked);
                if (linked) onChange({ lidColor: config.caseColor });
              }}
              title={lidLinked ? 'Lid follows the base colour — click to customise separately' : 'Link lid colour to base'}
            >
              {lidLinked ? <Link2 size={13} /> : <Link2Off size={13} />}
              {lidLinked ? 'Linked' : 'Separate lid'}
            </button>
          </div>
          <SwatchPicker
            value={config.caseColor}
            onChange={(hex) => onChange(lidLinked ? { caseColor: hex, lidColor: hex } : { caseColor: hex })}
          />
          {!lidLinked && (
            <>
              <span className="field-label strong">Lid</span>
              <SwatchPicker value={config.lidColor} onChange={(hex) => onChange({ lidColor: hex })} />
            </>
          )}
          <span className="field-label strong">Clasp (Latch)</span>
          <SwatchPicker value={config.claspColor} onChange={(hex) => onChange({ claspColor: hex })} />
        </div>
      </Section>

      {/* ---- Text ---- */}
      <Section title="Lid Text" icon={<Type size={16} />}>
        <div className="field-stack">
          <ScryfallSearch onSelectCard={onSelectCard} />
          <label className="field">
            <span className="field-label strong">Deck / commander name</span>
            <input
              className="text-input"
              type="text"
              value={config.text}
              placeholder="Urza, Chief Artificer"
              spellCheck={false}
              onChange={(e) => onChange({ text: e.target.value })}
            />
          </label>
          <span className="field-label strong">Text color</span>
          <SwatchPicker value={config.textColor} onChange={(hex) => onChange({ textColor: hex })} />

          <label className="field">
            <span className="field-label strong">Font</span>
            <div className="font-row">
              <select
                className="select-input"
                value={config.fontId}
                onChange={(e) => onChange({ fontId: e.target.value })}
              >
                {FONT_GROUPS.map(([category, fonts]) => (
                  <optgroup key={category} label={category}>
                    {fonts.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
                {customFontName && <option value="custom">{customFontName} (uploaded)</option>}
              </select>
              <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()}>
                <Upload size={14} />
                Upload Font (.ttf/.otf)
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".ttf,.otf,font/ttf,font/otf"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadFont(f);
                  e.target.value = '';
                }}
              />
            </div>
          </label>

          <Toggle
            checked={config.autoFitText}
            onChange={(v) => onChange({ autoFitText: v })}
            label="Auto-fit text to the lid"
          />
          <Toggle
            checked={Boolean(config.singleLineText)}
            onChange={(v) => onChange({ singleLineText: v })}
            label="Single line"
          />
          <Toggle
            checked={Boolean(config.flipLid180)}
            onChange={(v) => onChange({ flipLid180: v })}
            label="Flip lid 180° (away from card window)"
          />
          <Slider
            label="Font size"
            value={config.fontSizeMm}
            min={4}
            max={30}
            step={0.5}
            disabled={config.autoFitText}
            onChange={(v) => onChange({ fontSizeMm: v })}
          />
        </div>
      </Section>

      {/* ---- Mana ---- */}
      <Section title="Mana Symbols" icon={<Sparkles size={16} />}>
        <div className="field-stack">
          <span className="field-label strong">Color identity</span>
          <div className="tabs">
            {PRESET_GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                className={`tab${presetGroup === g.id ? ' active' : ''}`}
                onClick={() => setPresetGroup(g.id)}
              >
                {g.label}
              </button>
            ))}
          </div>
          <div className="pill-wrap">
            {COLOR_IDENTITY_PRESETS.filter((p) => p.group === presetGroup).map((p) => (
              <button
                key={p.id}
                type="button"
                className={`pill${activePreset?.id === p.id ? ' active' : ''}`}
                title={p.codes.join(' ')}
                onClick={() => {
                  onChange({ symbols: p.codes.map((c) => createManaSymbolSpec(c)), symbolLayout: p.defaultLayout });
                  setExpanded(null);
                }}
              >
                <span className="pill-pips">
                  {p.codes.map((c, i) => {
                    const d = MANA_SYMBOL_DEFS[c];
                    return <ManaIcon key={i} code={c} badgeColor={d.defaultBadgeHex} iconColor={d.defaultIconHex} size={14} />;
                  })}
                </span>
                {p.name}
              </button>
            ))}
          </div>

          <div className="field-row-head">
            <span className="field-label strong">Active symbols ({symbols.length})</span>
            <div className="add-row">
              {MANA_CODES.map((c) => {
                const d = MANA_SYMBOL_DEFS[c];
                return (
                  <button
                    key={c}
                    type="button"
                    className="add-btn"
                    disabled={symbols.length >= MAX_SYMBOLS}
                    title={`Add ${d.name}`}
                    onClick={() => setSymbols([...symbols, createManaSymbolSpec(c)])}
                  >
                    <Plus size={10} />
                    {c}
                  </button>
                );
              })}
            </div>
          </div>

          {symbols.length === 0 && <div className="empty-note">No symbols — the lid shows text only.</div>}
          <div className="symbol-list">
            {symbols.map((s, i) => (
              <div key={`${i}-${s.code}`} className={`symbol-card${expanded === i ? ' expanded' : ''}`}>
                <div className="symbol-row">
                  <button
                    type="button"
                    className="symbol-main"
                    onClick={() => setExpanded(expanded === i ? null : i)}
                    title="Edit colors"
                  >
                    <ManaIcon code={s.code} badgeColor={s.badgeColor} iconColor={s.iconColor} size={34} />
                    <span className="symbol-name">{MANA_SYMBOL_DEFS[s.code]?.name ?? s.code}</span>
                    <ChevronDown size={14} className="symbol-caret" />
                  </button>
                  <div className="symbol-actions">
                    <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} title="Move left">
                      <ArrowLeft size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={i === symbols.length - 1}
                      onClick={() => move(i, 1)}
                      title="Move right"
                    >
                      <ArrowRight size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger"
                      onClick={() => {
                        setSymbols(symbols.filter((_, k) => k !== i));
                        setExpanded(null);
                      }}
                      title="Remove"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
                {expanded === i && (
                  <div className="symbol-colors">
                    <div>
                      <span className="field-label">Badge</span>
                      <SwatchPicker
                        compact
                        value={s.badgeColor}
                        onChange={(hex) => setSymbols(symbols.map((x, k) => (k === i ? { ...x, badgeColor: hex } : x)))}
                      />
                    </div>
                    <div>
                      <span className="field-label">Icon</span>
                      <SwatchPicker
                        compact
                        value={s.iconColor}
                        onChange={(hex) => setSymbols(symbols.map((x, k) => (k === i ? { ...x, iconColor: hex } : x)))}
                      />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          <span className="field-label strong">Layout</span>
          <div className="layout-btns">
            {LAYOUTS.map((l) => (
              <button
                key={l.id}
                type="button"
                className={`layout-btn${config.symbolLayout === l.id ? ' active' : ''}`}
                onClick={() => onChange({ symbolLayout: l.id })}
              >
                {l.glyph}
                <span>{l.label}</span>
              </button>
            ))}
          </div>

          <span className="field-label strong">Symbol side</span>
          <div className="segmented">
            {(['left', 'right'] as const).map((side) => (
              <button
                key={side}
                type="button"
                className={config.symbolSide === side ? 'active' : ''}
                onClick={() => onChange({ symbolSide: side })}
              >
                {side === 'left' ? 'Left' : 'Right'}
              </button>
            ))}
          </div>

          <Slider
            label="Symbol diameter"
            value={config.symbolDiameterMm}
            min={6}
            max={20}
            step={0.5}
            onChange={(v) => onChange({ symbolDiameterMm: v })}
          />
          <Slider
            label="Symbol gap"
            value={config.symbolGapMm}
            min={0}
            max={10}
            step={0.5}
            onChange={(v) => onChange({ symbolGapMm: v })}
          />
        </div>
      </Section>
    </div>
  );
}
