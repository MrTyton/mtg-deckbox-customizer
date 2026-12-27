import { resolveFilament } from './SwatchPicker';
import { getModelMeta } from '../data/models';
import type { DeckboxConfig } from '../engine';

export interface BatchItem {
  id: string;
  savedAt?: number;
  config: Omit<DeckboxConfig, 'customFontBuffer'> & { customFontBuffer?: ArrayBuffer };
  customFontName: string | null;
  /** Deduplicated uppercase #RRGGBB colours used by this box (case, lid, clasp, text, every pip) */
  colors: string[];
}

export function modelShortLabel(id: DeckboxConfig['modelId']): string {
  return getModelMeta(id)?.shortLabel ?? id;
}
export function modelLongName(id: DeckboxConfig['modelId']): string {
  const m = getModelMeta(id);
  return m ? `${m.name} (${m.shortLabel})` : id;
}

let counter = 0;
export function newBatchId(): string {
  counter += 1;
  return `box-${Date.now().toString(36)}-${counter}`;
}

export function cloneConfig(c: Omit<DeckboxConfig, 'customFontBuffer'> & { customFontBuffer?: ArrayBuffer }): DeckboxConfig {
  return { ...c, symbols: c.symbols.map((s) => ({ ...s })) };
}

export function collectColors(c: Omit<DeckboxConfig, 'customFontBuffer'>): string[] {
  const set = new Set<string>();
  const add = (h: string) => set.add(h.toUpperCase());
  add(c.caseColor);
  add(c.lidColor);
  add(c.claspColor);
  if (c.text.trim()) add(c.textColor);
  for (const s of c.symbols) {
    add(s.badgeColor);
    add(s.iconColor);
  }
  return Array.from(set);
}

export function makeBatchItem(config: DeckboxConfig, customFontName: string | null): BatchItem {
  const cfg = cloneConfig(config);
  return { id: newBatchId(), config: cfg, customFontName, colors: collectColors(cfg) };
}

export interface FilamentUsage {
  id: string;
  name: string;
  material: string;
  brand: string;
  hex: string;
  boxes: number;
}

/** Deduplicated filament union across the batch with per-filament box usage counts. */
export function summarizeFilaments(items: BatchItem[]): FilamentUsage[] {
  const map = new Map<string, FilamentUsage>();
  for (const item of items) {
    const seen = new Set<string>();
    for (const hex of item.colors) {
      const f = resolveFilament(hex);
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      const u = map.get(f.id);
      if (u) u.boxes += 1;
      else map.set(f.id, { id: f.id, name: f.name, material: f.material, brand: f.brand, hex: f.hex, boxes: 1 });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.boxes - a.boxes || a.material.localeCompare(b.material) || a.name.localeCompare(b.name));
}

export function boxLabel(item: BatchItem, index: number): string {
  return item.config.text.trim() || `Deckbox ${index + 1}`;
}

export function buildChecklist(items: BatchItem[]): string {
  const usage = summarizeFilaments(items);
  const lines: string[] = [];
  lines.push('MTG Deckbox Customizer — Batch Filament Checklist');
  lines.push('='.repeat(50));
  lines.push(`Total boxes: ${items.length}`);
  lines.push(`Unique filaments: ${usage.length}`);
  lines.push('');
  lines.push('FILAMENTS NEEDED');
  lines.push('-'.repeat(50));
  for (const u of usage) {
    lines.push(`[ ] ${u.brand} ${u.material} — ${u.name} (${u.hex.toUpperCase()})  ×${u.boxes}`);
  }
  lines.push('');
  lines.push('BOXES');
  lines.push('-'.repeat(50));
  items.forEach((item, i) => {
    const c = item.config;
    const name = (hex: string) => {
      const f = resolveFilament(hex);
      return `${f.name} (${f.material})`;
    };
    lines.push(`${i + 1}. ${boxLabel(item, i)}`);
    lines.push(`   Model:   ${modelLongName(c.modelId)}${c.flipLid180 ? ' [Flipped 180°]' : ''}`);
    lines.push(`   Mana:    ${c.symbols.length ? c.symbols.map((s) => s.code).join(' ') : '(none)'}  [${c.symbolLayout}, ${c.symbolSide}]`);
    lines.push(`   Case:    ${name(c.caseColor)}`);
    if (c.lidColor.toUpperCase() !== c.caseColor.toUpperCase()) lines.push(`   Lid:     ${name(c.lidColor)}`);
    lines.push(`   Clasp:   ${name(c.claspColor)}`);
    lines.push(`   Text:    ${name(c.textColor)}`);
    c.symbols.forEach((s) => {
      lines.push(`   Pip ${s.code}:   badge ${name(s.badgeColor)}, icon ${name(s.iconColor)}`);
    });
    lines.push('');
  });
  return lines.join('\n');
}
