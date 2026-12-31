import { resolveFilament } from './SwatchPicker';
import { getModelMeta } from '../data/models';
import { getContrastBorderColor } from '../engine';
import type { DeckboxConfig } from '../engine';

export interface BatchItem {
  id: string;
  savedAt?: number;
  owner?: string;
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
    const border = getContrastBorderColor(c.lidColor, s.badgeColor);
    if (border) add(border);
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

export function boxExportLabel(item: BatchItem, index: number): string {
  const name = boxLabel(item, index);
  const owner = item.owner?.trim();
  return owner ? `[${owner}] ${name}` : name;
}

function csvCell(v: string): string {
  if (/[",\r\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildRunSetupText(
  runIndex: number,
  totalRuns: number,
  runItems: BatchItem[],
  runColors: string[],
): string {
  const lines: string[] = [];
  lines.push(`MTG Deckbox Print Run ${runIndex} of ${totalRuns}`);
  lines.push('='.repeat(54));
  lines.push(`Boxes in run: ${runItems.length}`);
  lines.push(`AMS colors:   ${runColors.length}/9`);
  lines.push('');
  lines.push('AMS FILAMENT SLOTS');
  lines.push('-'.repeat(54));
  runColors.forEach((hex, i) => {
    const f = resolveFilament(hex);
    lines.push(`Slot ${i + 1}: ${f.brand} ${f.material} — ${f.name} (${hex.toUpperCase()})`);
  });
  lines.push('');
  lines.push('BOXES IN THIS RUN');
  lines.push('-'.repeat(54));
  runItems.forEach((item, i) => {
    const c = item.config;
    lines.push(`${i + 1}. ${boxExportLabel(item, i)}`);
    lines.push(`   Model: ${modelLongName(c.modelId)}${c.flipLid180 ? ' [Flipped 180°]' : ''}`);
    lines.push(`   Mana:  ${c.symbols.length ? c.symbols.map((s) => s.code).join(' ') : '(none)'}`);
    lines.push(`   Colors: ${item.colors.map((h) => resolveFilament(h).name).join(', ')}`);
  });
  return lines.join('\n');
}

export function buildManifestCsv(
  runs: Array<{ runIndex: number; items: Array<{ item: BatchItem; index: number }> }>,
): string {
  const header = ['Run', 'Owner', 'Deck Name', 'Model', 'Flipped 180', 'Mana', 'Color Count', 'Filaments'];
  const rows: string[] = [header.map(csvCell).join(',')];
  for (const r of runs) {
    for (const { item, index } of r.items) {
      const c = item.config;
      const filaments = item.colors.map((h) => resolveFilament(h).name).join('; ');
      rows.push(
        [
          `Run ${r.runIndex}`,
          item.owner?.trim() ?? '',
          boxLabel(item, index),
          modelShortLabel(c.modelId),
          c.flipLid180 ? 'Yes' : 'No',
          c.symbols.map((s) => s.code).join(''),
          String(item.colors.length),
          filaments,
        ]
          .map(csvCell)
          .join(','),
      );
    }
  }
  return rows.join('\n');
}

export function buildPackingListHtml(
  runs: Array<{ runIndex: number; colors: string[]; items: Array<{ item: BatchItem; index: number }> }>,
): string {
  const byOwner = new Map<string, Array<{ runIndex: number; item: BatchItem; index: number }>>();
  let totalBoxes = 0;
  for (const r of runs) {
    for (const { item, index } of r.items) {
      totalBoxes += 1;
      const key = item.owner?.trim() || 'Unassigned';
      const arr = byOwner.get(key) ?? [];
      arr.push({ runIndex: r.runIndex, item, index });
      byOwner.set(key, arr);
    }
  }
  const sections = Array.from(byOwner.entries())
    .map(([owner, list]) => {
      const rows = list
        .map(({ runIndex, item, index }) => {
          const c = item.config;
          const chips = item.colors
            .map((h) => {
              const f = resolveFilament(h);
              return `<span class="chip"><span class="dot" style="background:${escapeHtml(h)}"></span>${escapeHtml(f.name)}</span>`;
            })
            .join('');
          return `<li>
            <span class="chk">&#9744;</span>
            <div class="info">
              <div class="title">
                <strong>${escapeHtml(boxLabel(item, index))}</strong>
                <span class="badge run">Run ${runIndex}</span>
                <span class="badge">${escapeHtml(modelShortLabel(c.modelId))}</span>
                ${c.flipLid180 ? '<span class="badge flip">180&deg;</span>' : ''}
              </div>
              <div class="meta">Mana: ${escapeHtml(c.symbols.length ? c.symbols.map((s) => s.code).join(' ') : 'None')} &middot; ${chips}</div>
            </div>
          </li>`;
        })
        .join('\n');
      return `<section class="group"><h2>${escapeHtml(owner)} <span>(${list.length} box${list.length === 1 ? '' : 'es'})</span></h2><ul>${rows}</ul></section>`;
    })
    .join('\n');

  const dateStr = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>MTG Deckbox Packing List</title>
<style>
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 28px auto; max-width: 860px; color: #1a1a24; background: #fff; line-height: 1.4; }
  header { border-bottom: 2px solid #222; padding-bottom: 10px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: baseline; }
  h1 { margin: 0; font-size: 22px; }
  .sub { color: #555; font-size: 13px; }
  .group { margin-bottom: 22px; break-inside: avoid; }
  h2 { font-size: 16px; margin: 0 0 8px; padding-bottom: 4px; border-bottom: 1px solid #ddd; }
  h2 span { font-weight: 400; color: #666; font-size: 13px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 10px; padding: 8px 0; border-bottom: 1px dashed #e3e3ea; align-items: flex-start; }
  .chk { font-size: 18px; line-height: 1.1; }
  .title { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .badge { font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: #eef6f0; color: #0a6e31; border: 1px solid #b5dfc2; }
  .badge.run { background: #eef2ff; color: #2b45a8; border-color: #c2cff9; }
  .badge.flip { background: #fdf0f7; color: #a1005d; border-color: #f3b8da; }
  .meta { font-size: 12px; color: #555; margin-top: 4px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .chip { display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px; border-radius: 999px; background: #f4f4f8; border: 1px solid #ddd; }
  .dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; border: 1px solid rgba(0,0,0,0.25); }
  @media print { body { margin: 12mm; } }
</style>
</head>
<body>
  <header>
    <div><h1>MTG Deckbox Packing List</h1><div class="sub">${totalBoxes} box${totalBoxes === 1 ? '' : 'es'} across ${runs.length} print run${runs.length === 1 ? '' : 's'}</div></div>
    <div class="sub">${escapeHtml(dateStr)}</div>
  </header>
  ${sections}
</body>
</html>`;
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
