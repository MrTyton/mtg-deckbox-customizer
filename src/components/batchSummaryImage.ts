import { FONT_OPTIONS } from '../data/fonts';
import { getManaSymbolPreviewSvgPath } from '../data/mana-symbols';
import { getModelMeta } from '../data/models';
import { collectColors, summarizeFilaments } from './batchUtils';
import type { BatchItem } from './batchUtils';
import { resolveFilament } from './SwatchPicker';
import type { DeckboxConfig, PaintedDeckboxResult } from '../engine';

export interface SummaryItem {
  config: DeckboxConfig;
  customFontName: string | null;
  owner?: string;
  result: PaintedDeckboxResult;
}

export interface SummaryPngOptions {
  title?: string;
  subtitle?: string;
  showSlotNumbers?: boolean;
}

const W = 1200;
const SCALE = 2;
const PAD = 40;
const FONT = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const BG = '#0e0e14';
const CARD = '#1a1a24';
const BORDER = '#2a2a38';
const TEXT = '#ececf3';
const MUTED = '#9a9ab0';
const FAINT = '#6c6c82';
const ACCENT = '#3ddc7a';

const LAYOUT_NAMES: Record<string, string> = {
  'inverted-triangle': 'Inverted triangle',
  triangle: 'Triangle',
  row: 'Row',
  column: 'Column',
};

function isDark(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 70;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function dot(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, hex: string) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = hex;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = isDark(hex) ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.28)';
  ctx.stroke();
}

function filamentLabel(hex: string): string {
  const f = resolveFilament(hex);
  return f.material === 'PLA Basic' ? f.name : `${f.name} (${f.material.replace('PLA ', '')})`;
}

function fontName(item: SummaryItem): string {
  if (item.config.fontId === 'custom') return item.customFontName ?? 'Custom font';
  return FONT_OPTIONS.find((f) => f.id === item.config.fontId)?.name ?? item.config.fontId;
}

/** Draw the imprinted lid's flat outer face in viewer space (u = +x, v = -y => default flipLid180=false reads L→R, upright). */
function drawLidPreview(
  ctx: CanvasRenderingContext2D,
  result: PaintedDeckboxResult,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.save();
  roundRect(ctx, x, y, w, h, 12);
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, '#2b2b3a');
  g.addColorStop(1, '#202030');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.clip();

  const mesh = result.lid;
  const V = mesh.vertices;
  const T = mesh.triangles;
  let minZ = Infinity;
  for (let i = 2; i < V.length; i += 3) if (V[i] < minZ) minZ = V[i];
  const tris: number[] = [];
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let t = 0; t < T.length / 3; t++) {
    const a = T[t * 3] * 3;
    const b = T[t * 3 + 1] * 3;
    const c = T[t * 3 + 2] * 3;
    if (Math.abs(V[a + 2] - minZ) > 0.15 || Math.abs(V[b + 2] - minZ) > 0.15 || Math.abs(V[c + 2] - minZ) > 0.15) continue;
    const ux = V[b] - V[a];
    const uy = V[b + 1] - V[a + 1];
    const vx = V[c] - V[a];
    const vy = V[c + 1] - V[a + 1];
    const nz = ux * vy - uy * vx;
    // all three vertices lie on the flat outer plane, so the normal is exactly ±Z; keep outward (-Z) facing ones
    if (nz >= 0) continue;
    tris.push(t);
    for (const o of [a, b, c]) {
      const u = V[o];
      const v = -V[o + 1];
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  if (tris.length > 0) {
    const pad = 14;
    const s = Math.min((w - pad * 2) / (maxU - minU), (h - pad * 2) / (maxV - minV));
    const ox = x + (w - (maxU - minU) * s) / 2;
    const oy = y + (h - (maxV - minV) * s) / 2;
    const px = (wx: number) => ox + (wx - minU) * s;
    const py = (wy: number) => oy + (maxV + wy) * s;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.7;
    for (const t of tris) {
      const a = T[t * 3] * 3;
      const b = T[t * 3 + 1] * 3;
      const c = T[t * 3 + 2] * 3;
      const col = result.palette[mesh.triangleColors ? mesh.triangleColors[t] : 0] ?? '#808080';
      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.moveTo(px(V[a]), py(V[a + 1]));
      ctx.lineTo(px(V[b]), py(V[b + 1]));
      ctx.lineTo(px(V[c]), py(V[c + 1]));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawPip(ctx: CanvasRenderingContext2D, code: DeckboxConfig['symbols'][number], cx: number, cy: number, r: number) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = code.badgeColor;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.stroke();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(r, r);
  ctx.fillStyle = code.iconColor;
  ctx.fill(new Path2D(getManaSymbolPreviewSvgPath(code.code)), 'evenodd');
  ctx.restore();
}

const ROW = 26;
const PART_X = 0;
const MANA_X = 290;

function partRows(c: DeckboxConfig): Array<[string, string]> {
  const rows: Array<[string, string]> = [['Case', c.caseColor]];
  if (c.lidColor.toUpperCase() !== c.caseColor.toUpperCase()) rows.push(['Lid', c.lidColor]);
  rows.push(['Clasp', c.claspColor]);
  if (c.text.trim()) rows.push(['Text', c.textColor]);
  return rows;
}

function cardHeight(item: SummaryItem): number {
  const rows = Math.max(partRows(item.config).length, item.config.symbols.length);
  return Math.max(176, 96 + rows * ROW + 18);
}

export async function renderBatchSummaryPng(items: SummaryItem[], opts?: SummaryPngOptions): Promise<Uint8Array> {
  try {
    await document.fonts?.ready;
  } catch {
    /* ignore */
  }

  const showSlots = Boolean(opts?.showSlotNumbers);
  const usage = summarizeFilaments(
    items.map((i) => ({ id: '', config: i.config, customFontName: i.customFontName, owner: i.owner, colors: collectColors(i.config) }) as BatchItem),
  );

  // ---- measure filament chips (flow layout) ----
  const measure = document.createElement('canvas').getContext('2d')!;
  const chipFont = `600 14px ${FONT}`;
  const badgeFont = `600 11px ${FONT}`;
  const countFont = `700 13px ${FONT}`;
  const chips = usage.map((u, idx) => {
    measure.font = chipFont;
    const nameW = measure.measureText(u.name).width;
    measure.font = badgeFont;
    const badgeW = measure.measureText(u.material).width + 14;
    const slotText = showSlots ? `S${idx + 1}` : '';
    const slotW = showSlots ? measure.measureText(slotText).width + 12 : 0;
    measure.font = countFont;
    const countW = measure.measureText(`×${u.boxes}`).width;
    return {
      u,
      slotText,
      slotW,
      nameW,
      badgeW,
      countW,
      w: 12 + (showSlots ? slotW + 8 : 0) + 20 + 8 + nameW + 8 + badgeW + 8 + countW + 12,
    };
  });
  const chipH = 36;
  const chipGap = 10;
  const innerW = W - PAD * 2;
  const chipPos: Array<{ x: number; y: number }> = [];
  let cx = 0;
  let cy = 0;
  for (const c of chips) {
    if (cx > 0 && cx + c.w > innerW) {
      cx = 0;
      cy += chipH + chipGap;
    }
    chipPos.push({ x: cx, y: cy });
    cx += c.w + chipGap;
  }
  const chipsHeight = chips.length ? cy + chipH : 0;

  // ---- vertical layout ----
  const headerH = 96;
  const sectionTitleH = 34;
  const cardGap = 16;
  const cardHeights = items.map(cardHeight);
  const totalH =
    PAD + headerH + sectionTitleH + chipsHeight + 28 + sectionTitleH + cardHeights.reduce((a, b) => a + b, 0) + cardGap * Math.max(items.length - 1, 0) + PAD + 18;

  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  canvas.height = Math.ceil(totalH) * SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = 'middle';

  // background
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, totalH);

  // header
  let y = PAD;
  ctx.fillStyle = TEXT;
  ctx.font = `700 30px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText(opts?.title ?? 'MTG Deckbox Batch Summary', PAD, y + 20);
  ctx.fillStyle = MUTED;
  ctx.font = `500 16px ${FONT}`;
  ctx.fillText(
    opts?.subtitle ?? `${items.length} box${items.length === 1 ? '' : 'es'} · ${usage.length} unique Bambu Lab PLA filament${usage.length === 1 ? '' : 's'}`,
    PAD,
    y + 56,
  );
  ctx.textAlign = 'right';
  ctx.fillStyle = FAINT;
  ctx.font = `500 14px ${FONT}`;
  ctx.fillText(new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }), W - PAD, y + 20);
  ctx.textAlign = 'left';
  ctx.fillStyle = BORDER;
  ctx.fillRect(PAD, y + headerH - 16, innerW, 1);
  y += headerH;

  // filaments
  ctx.fillStyle = ACCENT;
  ctx.font = `700 13px ${FONT}`;
  ctx.fillText(showSlots ? 'AMS FILAMENT SLOTS' : 'FILAMENTS NEEDED', PAD, y + 8);
  y += sectionTitleH;
  chips.forEach((c, i) => {
    const px = PAD + chipPos[i].x;
    const py = y + chipPos[i].y;
    roundRect(ctx, px, py, c.w, chipH, 18);
    ctx.fillStyle = CARD;
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = 1;
    ctx.stroke();
    let x = px + 12;
    if (showSlots) {
      roundRect(ctx, x, py + 8, c.slotW, 20, 6);
      ctx.fillStyle = 'rgba(0,174,66,0.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,174,66,0.55)';
      ctx.stroke();
      ctx.fillStyle = ACCENT;
      ctx.font = badgeFont;
      ctx.fillText(c.slotText, x + 6, py + chipH / 2 + 0.5);
      x += c.slotW + 8;
    }
    dot(ctx, x + 10, py + chipH / 2, 9, c.u.hex);
    x += 20 + 8;
    ctx.fillStyle = TEXT;
    ctx.font = chipFont;
    ctx.fillText(c.u.name, x, py + chipH / 2 + 0.5);
    x += c.nameW + 8;
    roundRect(ctx, x, py + 9, c.badgeW, 18, 9);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.strokeStyle = '#3b3b50';
    ctx.stroke();
    ctx.fillStyle = '#b5b5c8';
    ctx.font = badgeFont;
    ctx.fillText(c.u.material, x + 7, py + chipH / 2 + 0.5);
    x += c.badgeW + 8;
    ctx.fillStyle = ACCENT;
    ctx.font = countFont;
    ctx.fillText(`×${c.u.boxes}`, x, py + chipH / 2 + 0.5);
  });
  y += chipsHeight + 28;

  // deckboxes
  ctx.fillStyle = ACCENT;
  ctx.font = `700 13px ${FONT}`;
  ctx.fillText('DECKBOXES', PAD, y + 8);
  y += sectionTitleH;

  items.forEach((item, i) => {
    const h = cardHeights[i];
    const c = item.config;
    roundRect(ctx, PAD, y, innerW, h, 16);
    ctx.fillStyle = CARD;
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = 1;
    ctx.stroke();

    // lid preview
    const pw = 470;
    const ph = Math.min(h - 32, 150);
    drawLidPreview(ctx, item.result, PAD + 16, y + (h - ph) / 2, pw, ph);

    // specs
    const sx = PAD + 16 + pw + 28;
    let sy = y + 28;
    ctx.fillStyle = TEXT;
    ctx.font = `700 22px ${FONT}`;
    const title = c.text.trim() || '(No text)';
    let shown = title;
    const maxTitleW = innerW - (sx - PAD) - 170;
    while (ctx.measureText(shown).width > maxTitleW && shown.length > 4) shown = shown.slice(0, -2);
    if (shown !== title) shown = shown.trimEnd() + '…';
    ctx.fillText(shown, sx, sy);
    const tw = ctx.measureText(shown).width;

    const label = getModelMeta(c.modelId)?.shortLabel ?? c.modelId;
    ctx.font = `700 12px ${FONT}`;
    const bw = ctx.measureText(label).width + 18;
    let bx = sx + tw + 14;
    roundRect(ctx, bx, sy - 11, bw, 22, 11);
    ctx.fillStyle = 'rgba(0,174,66,0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,174,66,0.55)';
    ctx.stroke();
    ctx.fillStyle = ACCENT;
    ctx.fillText(label, bx + 9, sy + 0.5);
    bx += bw + 8;
    if (item.owner?.trim()) {
      const ow = ctx.measureText(item.owner.trim()).width + 18;
      roundRect(ctx, bx, sy - 11, ow, 22, 11);
      ctx.fillStyle = 'rgba(100,116,229,0.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(100,116,229,0.55)';
      ctx.stroke();
      ctx.fillStyle = '#aeb9ff';
      ctx.fillText(item.owner.trim(), bx + 9, sy + 0.5);
    }

    sy += 28;
    ctx.fillStyle = MUTED;
    ctx.font = `500 13px ${FONT}`;
    const meta = `${fontName(item)}  ·  ${LAYOUT_NAMES[c.symbolLayout] ?? c.symbolLayout}  ·  ${c.symbolDiameterMm} mm, ${c.symbolGapMm} mm gap${c.flipLid180 ? '  ·  Flipped 180°' : ''}`;
    ctx.fillText(meta, sx, sy);
    sy += 34;

    // parts
    ctx.fillStyle = FAINT;
    ctx.font = `700 11px ${FONT}`;
    ctx.fillText('FILAMENTS', sx + PART_X, sy - 10);
    ctx.fillText('MANA SYMBOLS', sx + MANA_X, sy - 10);
    partRows(c).forEach(([name, hex], k) => {
      const ry = sy + 8 + k * ROW;
      dot(ctx, sx + PART_X + 8, ry, 7, hex);
      ctx.fillStyle = FAINT;
      ctx.font = `600 12px ${FONT}`;
      ctx.fillText(name, sx + PART_X + 24, ry + 0.5);
      ctx.fillStyle = TEXT;
      ctx.font = `600 13px ${FONT}`;
      ctx.fillText(filamentLabel(hex), sx + PART_X + 70, ry + 0.5);
    });
    if (c.symbols.length === 0) {
      ctx.fillStyle = FAINT;
      ctx.font = `500 13px ${FONT}`;
      ctx.fillText('None', sx + MANA_X, sy + 8);
    }
    c.symbols.forEach((s, k) => {
      const ry = sy + 8 + k * ROW;
      drawPip(ctx, s, sx + MANA_X + 10, ry, 10);
      ctx.fillStyle = TEXT;
      ctx.font = `700 12px ${FONT}`;
      ctx.fillText(s.code, sx + MANA_X + 28, ry + 0.5);
      let x = sx + MANA_X + 46;
      dot(ctx, x + 5, ry, 5, s.badgeColor);
      ctx.fillStyle = MUTED;
      ctx.font = `500 12px ${FONT}`;
      const bt = filamentLabel(s.badgeColor);
      ctx.fillText(bt, x + 14, ry + 0.5);
      x += 14 + ctx.measureText(bt).width + 10;
      dot(ctx, x + 5, ry, 5, s.iconColor);
      ctx.fillStyle = MUTED;
      ctx.font = `500 12px ${FONT}`;
      ctx.fillText(filamentLabel(s.iconColor), x + 14, ry + 0.5);
    });

    y += h + cardGap;
  });

  // footer
  ctx.fillStyle = FAINT;
  ctx.font = `500 12px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText('Generated by MTG Deckbox Customizer · Bambu Lab PLA', W - PAD, totalH - 22);

  const blob: Blob = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode summary PNG'))), 'image/png'),
  );
  return new Uint8Array(await blob.arrayBuffer());
}
