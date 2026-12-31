/**
 * Vector layout of lid artwork (commander name + mana symbols).
 *
 * COORDINATE SPACE ("viewer space"):
 *   All artwork returned from this module lives in a 2D (u, v) space as seen
 *   when looking straight at the lid's outer face from -Z (the outer face has
 *   outward normal (0,0,-1)).  +u is the viewer's right, +v is the viewer's up,
 *   so text reads left-to-right and upright.
 *   Viewer space maps to model/world XY by:   worldX = -u,  worldY = +v
 *   (cross((-1,0,0),(0,1,0)) = (0,0,-1) = outward normal, so this is a proper view).
 *
 * Rings returned here may be closed (first point repeated at the end) because
 * `polygon-clipping` emits closed rings; consumers must tolerate both.
 */
import polygonClipping from 'polygon-clipping';
import type opentype from 'opentype.js';
import type {
  ColorMultiPolygon,
  ColorPolygon,
  ColorRing,
  DeckboxConfig,
  LidFaceBounds,
  ManaCode,
  ManaSymbolSpec,
  SymbolLayout,
} from './mesh-types';
import { MANA_SYMBOL_DEFS } from '../data/mana-symbols';

/** Minimal mana-symbol geometry the layout needs (subset of ManaSymbolDef). */
export interface ManaSymbolGeometry {
  /** Icon shapes, normalized to the unit badge circle (radius 1 centered at 0,0). */
  iconPolygons: ColorMultiPolygon;
  /** True if iconPolygons are given Y-down (SVG style) and need flipping. Default false. */
  yDown?: boolean;
}
export type ManaSymbolGeometryMap = Partial<Record<ManaCode, ManaSymbolGeometry>>;

export interface PlacedSymbol {
  spec: ManaSymbolSpec;
  /** Center in viewer space */
  cx: number;
  cy: number;
  /** Outer symbol radius (mm) */
  radius: number;
  /** Full badge disc polygon (viewer space) */
  badge: ColorMultiPolygon;
  /** Inner icon polygons (viewer space) */
  icon: ColorMultiPolygon;
  /** Optional contrasting outer border disc (viewer space) when badgeColor matches lidColor */
  border?: ColorMultiPolygon;
  /** Contrasting border hex color ('#000000' or '#FFFFFF') when border is present */
  borderColor?: string;
}

export interface Rect {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
}

export interface LidArtworkLayout {
  /** Inset safe rectangle on the lid face (viewer space) */
  safeRect: Rect;
  /** Union of all text glyph outlines (viewer space) */
  text: ColorMultiPolygon;
  textBounds: Rect | null;
  symbols: PlacedSymbol[];
  symbolBounds: Rect | null;
  /** Effective font size used (mm em-size) */
  fontSizeMm: number;
  warnings: string[];
}

export const LID_SAFE_INSET_MM = 2.0;
export const TEXT_SYMBOL_GAP_MM = 3.0;
/** Max chord deviation when flattening Beziers (mm) */
export const CURVE_TOLERANCE_MM = 0.12;

type Pt = [number, number];

/** Viewer space -> model XY. */
export function viewerToWorld(u: number, v: number): [number, number] {
  return [-u, v];
}
/** Model XY -> viewer space. */
export function worldToViewer(x: number, y: number): [number, number] {
  return [-x, y];
}

/* ------------------------------------------------------------------ */
/* Polygon helpers                                                     */
/* ------------------------------------------------------------------ */

export function ringSignedArea(ring: ArrayLike<Pt>): number {
  let a = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Remove closing duplicate + consecutive duplicate points. Returns open ring. */
export function cleanRing(ring: ColorRing, eps = 1e-6): ColorRing {
  const out: ColorRing = [];
  for (const p of ring) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) <= eps && Math.abs(last[1] - p[1]) <= eps) continue;
    out.push([p[0], p[1]]);
  }
  while (out.length > 1) {
    const f = out[0];
    const l = out[out.length - 1];
    if (Math.abs(f[0] - l[0]) <= eps && Math.abs(f[1] - l[1]) <= eps) out.pop();
    else break;
  }
  return out;
}

export function multiPolygonBounds(mp: ColorMultiPolygon): Rect | null {
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const poly of mp) {
    for (const ring of poly) {
      for (const p of ring) {
        if (p[0] < uMin) uMin = p[0];
        if (p[0] > uMax) uMax = p[0];
        if (p[1] < vMin) vMin = p[1];
        if (p[1] > vMax) vMax = p[1];
      }
    }
  }
  return uMin <= uMax ? { uMin, uMax, vMin, vMax } : null;
}

export function transformMultiPolygon(
  mp: ColorMultiPolygon,
  fn: (x: number, y: number) => [number, number],
): ColorMultiPolygon {
  return mp.map((poly) => poly.map((ring) => ring.map((p) => fn(p[0], p[1]))));
}

function rectToPolygon(r: Rect): ColorPolygon {
  return [
    [
      [r.uMin, r.vMin],
      [r.uMax, r.vMin],
      [r.uMax, r.vMax],
      [r.uMin, r.vMax],
    ],
  ];
}

export function unionAll(polys: ColorPolygon[]): ColorMultiPolygon {
  const valid = polys.filter((p) => p.length > 0 && p[0].length >= 3);
  if (valid.length === 0) return [];
  if (valid.length === 1) return polygonClipping.union(valid[0]);
  return polygonClipping.union(valid[0], ...valid.slice(1));
}

/* ------------------------------------------------------------------ */
/* Glyph flattening                                                    */
/* ------------------------------------------------------------------ */

function flattenQuad(out: Pt[], p0: Pt, p1: Pt, p2: Pt, tol: number) {
  const dx = p0[0] - 2 * p1[0] + p2[0];
  const dy = p0[1] - 2 * p1[1] + p2[1];
  const d = Math.hypot(dx, dy);
  const n = Math.max(2, Math.ceil(Math.sqrt(d / (4 * tol))));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const mt = 1 - t;
    out.push([
      mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
      mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
    ]);
  }
}

function flattenCubic(out: Pt[], p0: Pt, p1: Pt, p2: Pt, p3: Pt, tol: number) {
  const d1 = Math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]);
  const d2 = Math.hypot(p1[0] - 2 * p2[0] + p3[0], p1[1] - 2 * p2[1] + p3[1]);
  const m = Math.max(d1, d2);
  const n = Math.max(2, Math.ceil(Math.sqrt((0.75 * m) / tol)));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const mt = 1 - t;
    const a = mt * mt * mt;
    const b = 3 * mt * mt * t;
    const c = 3 * mt * t * t;
    const d = t * t * t;
    out.push([
      a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
      a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
    ]);
  }
}

/**
 * Flatten an opentype.js path into closed rings. Output coordinates are
 * (x, -y): i.e. already flipped from font/SVG y-down into y-up.
 */
export function flattenOpenTypePath(path: opentype.Path, tolMm = CURVE_TOLERANCE_MM): ColorRing[] {
  const rings: ColorRing[] = [];
  let cur: Pt[] = [];
  let cursor: Pt = [0, 0];
  const flush = () => {
    if (cur.length >= 3) rings.push(cleanRing(cur));
    cur = [];
  };
  for (const c of path.commands) {
    switch (c.type) {
      case 'M':
        flush();
        cursor = [c.x, -c.y];
        cur = [cursor];
        break;
      case 'L':
        cursor = [c.x, -c.y];
        cur.push(cursor);
        break;
      case 'Q': {
        const p1: Pt = [c.x1, -c.y1];
        const p2: Pt = [c.x, -c.y];
        flattenQuad(cur, cursor, p1, p2, tolMm);
        cursor = p2;
        break;
      }
      case 'C': {
        const p1: Pt = [c.x1, -c.y1];
        const p2: Pt = [c.x2, -c.y2];
        const p3: Pt = [c.x, -c.y];
        flattenCubic(cur, cursor, p1, p2, p3, tolMm);
        cursor = p3;
        break;
      }
      case 'Z':
        flush();
        break;
    }
  }
  flush();
  return rings.filter((r) => r.length >= 3 && Math.abs(ringSignedArea(r)) > 1e-8);
}

/**
 * Convert the rings of one glyph into a clean MultiPolygon using non-zero
 * winding semantics: rings with the glyph's dominant orientation are fills,
 * opposite orientation rings are counters (holes).
 */
export function glyphRingsToMultiPolygon(rings: ColorRing[]): ColorMultiPolygon {
  if (rings.length === 0) return [];
  let domSign = 1;
  let maxA = 0;
  for (const r of rings) {
    const a = ringSignedArea(r);
    if (Math.abs(a) > maxA) {
      maxA = Math.abs(a);
      domSign = Math.sign(a);
    }
  }
  const fills: ColorPolygon[] = [];
  const holes: ColorPolygon[] = [];
  for (const r of rings) {
    const a = ringSignedArea(r);
    if (Math.sign(a) === domSign) fills.push([r]);
    else holes.push([r]);
  }
  let result = unionAll(fills);
  if (holes.length > 0 && result.length > 0) {
    const holeU = unionAll(holes);
    result = polygonClipping.difference(result, holeU);
  }
  return result;
}

/** Text of one line -> MultiPolygon in y-up coordinates, origin at baseline start. */
function lineToMultiPolygon(font: opentype.Font, line: string, sizeMm: number): ColorMultiPolygon {
  if (line.trim().length === 0) return [];
  const paths = font.getPaths(line, 0, 0, sizeMm);
  const glyphPolys: ColorPolygon[] = [];
  for (const p of paths) {
    const rings = flattenOpenTypePath(p, CURVE_TOLERANCE_MM);
    for (const poly of glyphRingsToMultiPolygon(rings)) glyphPolys.push(poly);
  }
  return unionAll(glyphPolys);
}

interface LineMetrics {
  line: string;
  /** ink bbox at reference size (y-up, baseline origin) */
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

const REF_SIZE = 100;
const LINE_SPACING_EM = 1.12;

function measureLine(font: opentype.Font, line: string): LineMetrics | null {
  if (line.trim().length === 0) return null;
  const bb = font.getPath(line, 0, 0, REF_SIZE).getBoundingBox();
  if (!isFinite(bb.x1) || bb.x2 <= bb.x1) return null;
  // y1/y2 here are y-down; flip to y-up
  return { line, x1: bb.x1, x2: bb.x2, y1: -bb.y2, y2: -bb.y1 };
}

/** Block bbox (at REF_SIZE) for stacked lines, each centered horizontally. */
function measureBlock(font: opentype.Font, lines: string[]) {
  let w = 0;
  let top = -Infinity;
  let bottom = Infinity;
  let any = false;
  lines.forEach((ln, i) => {
    const m = measureLine(font, ln);
    if (!m) return;
    any = true;
    w = Math.max(w, m.x2 - m.x1);
    const off = -i * LINE_SPACING_EM * REF_SIZE; // baseline of line i (y-up)
    top = Math.max(top, m.y2 + off);
    bottom = Math.min(bottom, m.y1 + off);
  });
  return any ? { width: w, height: top - bottom } : null;
}

function candidateLineBreaks(text: string): string[][] {
  const clean = text.replace(/\s+/g, ' ').trim();
  const cands: string[][] = [[clean]];
  const words = clean.split(' ');
  if (words.length >= 2) {
    // all 2-line splits
    for (let i = 1; i < words.length; i++) {
      cands.push([words.slice(0, i).join(' '), words.slice(i).join(' ')]);
    }
  }
  if (words.length >= 3) {
    // 3-line even-ish splits are overkill for names; skip.
  }
  return cands;
}

/** Build stacked, horizontally centered text at `sizeMm`, centered on (0,0) by ink bbox. */
function buildTextBlock(font: opentype.Font, lines: string[], sizeMm: number): ColorMultiPolygon {
  const k = sizeMm / REF_SIZE;
  const polys: ColorPolygon[] = [];
  let top = -Infinity;
  let bottom = Infinity;
  let left = Infinity;
  let right = -Infinity;
  const perLine: { mp: ColorMultiPolygon; cx: number }[] = [];
  lines.forEach((ln, i) => {
    const mp = lineToMultiPolygon(font, ln, sizeMm);
    if (mp.length === 0) return;
    const off = -i * LINE_SPACING_EM * sizeMm;
    const moved = transformMultiPolygon(mp, (x, y) => [x, y + off]);
    const b = multiPolygonBounds(moved)!;
    top = Math.max(top, b.vMax);
    bottom = Math.min(bottom, b.vMin);
    left = Math.min(left, b.uMin);
    right = Math.max(right, b.uMax);
    perLine.push({ mp: moved, cx: (b.uMin + b.uMax) / 2 });
  });
  if (perLine.length === 0) return [];
  void k;
  const cy = (top + bottom) / 2;
  for (const pl of perLine) {
    const moved = transformMultiPolygon(pl.mp, (x, y) => [x - pl.cx, y - cy]);
    for (const poly of moved) polys.push(poly);
  }
  return polys;
}

/* ------------------------------------------------------------------ */
/* Mana symbol layout                                                  */
/* ------------------------------------------------------------------ */

export function circlePolygon(cx: number, cy: number, r: number, segments = 64): ColorPolygon {
  const ring: ColorRing = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    ring.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return [ring];
}

/** Row counts (top to bottom) for each layout. */
export function symbolRowCounts(n: number, layout: SymbolLayout): number[] {
  if (n <= 0) return [];
  switch (layout) {
    case 'row':
      return [n];
    case 'column':
      return Array.from({ length: n }, () => 1);
    case 'inverted-triangle':
      if (n === 1) return [1];
      return [Math.ceil(n / 2), Math.floor(n / 2)];
    case 'triangle':
      if (n === 1) return [1];
      return [Math.floor(n / 2), Math.ceil(n / 2)];
  }
}

/** Returns centers (relative to cluster center, viewer space, y-up) plus cluster size. */
export function computeSymbolCenters(
  n: number,
  layout: SymbolLayout,
  diameter: number,
  gap: number,
): { centers: Pt[]; width: number; height: number } {
  const rows = symbolRowCounts(n, layout);
  if (rows.length === 0) return { centers: [], width: 0, height: 0 };
  const pitch = diameter + gap;
  const maxCount = Math.max(...rows);
  const width = (maxCount - 1) * pitch + diameter;
  // hex-style tighter packing when row counts differ (true triangle look)
  const rowPitch = rows.length > 1 && rows[0] !== rows[1] ? (pitch * Math.sqrt(3)) / 2 : pitch;
  const height = (rows.length - 1) * rowPitch + diameter;
  const centers: Pt[] = [];
  rows.forEach((count, ri) => {
    const y = height / 2 - diameter / 2 - ri * rowPitch;
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * pitch;
      centers.push([x, y]);
    }
  });
  return { centers, width, height };
}

function normalizeHexUpper(hex: string): string {
  let h = (hex ?? '').trim().toUpperCase();
  if (!h.startsWith('#')) h = '#' + h;
  if (h.length === 4) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
  if (h.length === 9) h = h.slice(0, 7);
  return h;
}

/**
 * When a mana symbol's badge color matches the lid color, returns a contrasting
 * border color ('#FFFFFF' for dark lids, '#000000' for light lids); otherwise null.
 */
export function getContrastBorderColor(
  lidHex: string,
  badgeHex: string,
): '#000000' | '#FFFFFF' | null {
  const lid = normalizeHexUpper(lidHex);
  const badge = normalizeHexUpper(badgeHex);
  if (lid !== badge || !/^#[0-9A-F]{6}$/.test(lid)) return null;
  const r = parseInt(lid.slice(1, 3), 16) / 255;
  const g = parseInt(lid.slice(3, 5), 16) / 255;
  const b = parseInt(lid.slice(5, 7), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < 0.35 ? '#FFFFFF' : '#000000';
}

function placeSymbol(
  spec: ManaSymbolSpec,
  geom: ManaSymbolGeometry | undefined,
  cx: number,
  cy: number,
  radius: number,
  lidColor: string,
): PlacedSymbol {
  const borderColor = getContrastBorderColor(lidColor, spec.badgeColor);
  const ringWidth = borderColor ? Math.min(1.1, Math.max(0.7, radius * 2 * 0.065)) : 0;
  const innerRadius = Math.max(0.5, radius - ringWidth);
  const badge: ColorMultiPolygon = [circlePolygon(cx, cy, innerRadius)];
  const border: ColorMultiPolygon | undefined = borderColor
    ? [circlePolygon(cx, cy, radius)]
    : undefined;
  let icon: ColorMultiPolygon = [];
  if (geom) {
    const flip = geom.yDown ? -1 : 1;
    icon = transformMultiPolygon(geom.iconPolygons, (x, y) => [
      cx + x * innerRadius,
      cy + flip * y * innerRadius,
    ]);
  }
  return borderColor
    ? { spec, cx, cy, radius, badge, icon, border, borderColor }
    : { spec, cx, cy, radius, badge, icon };
}

/* ------------------------------------------------------------------ */
/* Main entry                                                          */
/* ------------------------------------------------------------------ */

export interface FaceRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function pointInRingEO(x: number, y: number, ring: ColorRing): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Largest axis-aligned rectangle (model XY) fully inside the flat-face polygon
 * (even-odd over all rings), found by rasterizing at cell mm and running the
 * classic maximal-rectangle-in-histogram algorithm.
 */
export function computeInscribedRect(rings: ColorRing[], cell = 0.25): FaceRect | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const r of rings)
    for (const p of r) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    }
  if (!(maxX > minX && maxY > minY)) return null;
  const nx = Math.ceil((maxX - minX) / cell);
  const ny = Math.ceil((maxY - minY) / cell);
  const heights = new Int32Array(nx);
  let best = 0;
  let bestRect: FaceRect | null = null;
  for (let j = 0; j < ny; j++) {
    const y = minY + (j + 0.5) * cell;
    for (let i = 0; i < nx; i++) {
      const x = minX + (i + 0.5) * cell;
      let c = 0;
      for (const r of rings) if (pointInRingEO(x, y, r)) c++;
      heights[i] = c & 1 ? heights[i] + 1 : 0;
    }
    // maximal rectangle in histogram ending at row j
    const stack: number[] = [];
    for (let i = 0; i <= nx; i++) {
      const h = i === nx ? 0 : heights[i];
      while (stack.length > 0 && heights[stack[stack.length - 1]] >= h) {
        const top = stack.pop()!;
        const height = heights[top];
        const left = stack.length > 0 ? stack[stack.length - 1] + 1 : 0;
        const width = i - left;
        const area = width * height;
        if (area > best) {
          best = area;
          bestRect = {
            minX: minX + left * cell,
            maxX: minX + (left + width) * cell,
            minY: minY + (j - height + 1) * cell,
            maxY: minY + (j + 1) * cell,
          };
        }
      }
      stack.push(i);
    }
  }
  return bestRect;
}

export interface LayoutOptions {
  symbolGeometry?: ManaSymbolGeometryMap;
  /** Axis-aligned rectangle (model XY) known to lie fully inside the flat face. Defaults to lidFace bbox. */
  faceRect?: FaceRect;
}

export function computeSafeRect(face: FaceRect, inset = LID_SAFE_INSET_MM): Rect {
  // worldX = -u => u range is [-maxX, -minX]
  return {
    uMin: -face.maxX + inset,
    uMax: -face.minX - inset,
    vMin: face.minY + inset,
    vMax: face.maxY - inset,
  };
}

export function layoutLidArtwork(
  config: DeckboxConfig,
  font: opentype.Font,
  lidFace: LidFaceBounds,
  options: LayoutOptions = {},
): LidArtworkLayout {
  const symbolGeometry: ManaSymbolGeometryMap =
    options.symbolGeometry ?? (MANA_SYMBOL_DEFS as unknown as ManaSymbolGeometryMap);
  const warnings: string[] = [];
  const safe = computeSafeRect(options.faceRect ?? lidFace);
  const safeW = safe.uMax - safe.uMin;
  const safeH = safe.vMax - safe.vMin;
  const centerV = (safe.vMin + safe.vMax) / 2;

  /* ---- symbols ---- */
  const symbols: PlacedSymbol[] = [];
  let symbolBounds: Rect | null = null;
  const n = config.symbols.length;
  if (n > 0) {
    let d = Math.max(1, config.symbolDiameterMm);
    const gap = Math.max(0, config.symbolGapMm);
    let cl = computeSymbolCenters(n, config.symbolLayout, d, gap);
    // shrink to fit safe height / 55% of the width
    const maxW = safeW * 0.55;
    const s = Math.min(1, safeH / cl.height, maxW / cl.width);
    if (s < 1) {
      d *= s;
      cl = computeSymbolCenters(n, config.symbolLayout, d, gap * s);
      warnings.push(`Mana symbols scaled to ${(s * 100).toFixed(0)}% to fit the lid.`);
    }
    const clusterCu =
      config.symbolSide === 'left' ? safe.uMin + cl.width / 2 : safe.uMax - cl.width / 2;
    config.symbols.forEach((spec, i) => {
      const [dx, dy] = cl.centers[i];
      symbols.push(
        placeSymbol(
          spec,
          symbolGeometry[spec.code],
          clusterCu + dx,
          centerV + dy,
          d / 2,
          config.lidColor,
        ),
      );
    });
    symbolBounds = {
      uMin: clusterCu - cl.width / 2,
      uMax: clusterCu + cl.width / 2,
      vMin: centerV - cl.height / 2,
      vMax: centerV + cl.height / 2,
    };
  }

  /* ---- text region ---- */
  let regionMin = safe.uMin;
  let regionMax = safe.uMax;
  if (symbolBounds) {
    if (config.symbolSide === 'left') regionMin = symbolBounds.uMax + TEXT_SYMBOL_GAP_MM;
    else regionMax = symbolBounds.uMin - TEXT_SYMBOL_GAP_MM;
  }
  const regionW = Math.max(1, regionMax - regionMin);
  const regionH = safeH;
  const regionCu = (regionMin + regionMax) / 2;

  let text: ColorMultiPolygon = [];
  let fontSize = config.fontSizeMm;
  const trimmed = (config.text ?? '').trim();
  if (trimmed.length > 0) {
    let lines: string[] = [trimmed.replace(/\s+/g, ' ')];
    if (config.autoFitText) {
      const FILL_H = 0.85;
      let bestScale = -1;
      let bestLines = lines;
      let singleScale = 0;
      const allCands = candidateLineBreaks(trimmed);
      (config.singleLineText ? allCands.slice(0, 1) : allCands).forEach((cand, idx) => {
        const m = measureBlock(font, cand);
        if (!m || m.width <= 0 || m.height <= 0) return;
        const scale = Math.min(regionW / m.width, (regionH * FILL_H) / m.height);
        if (idx === 0) singleScale = scale;
        // prefer single line unless a split is notably larger
        const bonus = idx === 0 ? 1.25 : 1;
        if (scale * bonus > bestScale) {
          bestScale = scale * bonus;
          bestLines = cand;
        }
      });
      lines = bestLines;
      const m = measureBlock(font, lines);
      if (m) {
        fontSize = Math.min(
          REF_SIZE * Math.min(regionW / m.width, (regionH * FILL_H) / m.height),
          // never absurdly large
          200,
        );
      }
      void singleScale;
    }
    text = buildTextBlock(font, lines, fontSize);
    const b = multiPolygonBounds(text);
    if (b) {
      text = transformMultiPolygon(text, (x, y) => [x + regionCu, y + centerV]);
      let tb = multiPolygonBounds(text)!;
      if (
        tb.uMin < safe.uMin - 1e-6 ||
        tb.uMax > safe.uMax + 1e-6 ||
        tb.vMin < safe.vMin - 1e-6 ||
        tb.vMax > safe.vMax + 1e-6 ||
        (symbolBounds &&
          (config.symbolSide === 'left' ? tb.uMin < symbolBounds.uMax : tb.uMax > symbolBounds.uMin))
      ) {
        warnings.push('Text exceeds the safe area of the lid and was clipped. Reduce font size or enable Auto-fit.');
        const clipRect: Rect = {
          uMin: Math.max(safe.uMin, config.symbolSide === 'left' && symbolBounds ? regionMin : safe.uMin),
          uMax: Math.min(safe.uMax, config.symbolSide === 'right' && symbolBounds ? regionMax : safe.uMax),
          vMin: safe.vMin,
          vMax: safe.vMax,
        };
        text = polygonClipping.intersection(text, rectToPolygon(clipRect));
        tb = multiPolygonBounds(text) ?? tb;
      }
    }
  }

  let finalText = text;
  let finalSymbols = symbols;
  let finalSymbolBounds = symbolBounds;

  // Default (flipLid180 === false) rotates 180 deg so artwork faces the -Y Commander Card Window
  // upright and left-to-right when the lid is closed on the base (+X right, -Y up on raw -Z face).
  if (!config.flipLid180) {
    const centerU = (safe.uMin + safe.uMax) / 2;
    const flipPt = (u: number, v: number): [number, number] => [2 * centerU - u, 2 * centerV - v];
    finalText = transformMultiPolygon(text, flipPt);
    finalSymbols = symbols.map((s) => {
      const [fcx, fcy] = flipPt(s.cx, s.cy);
      return {
        ...s,
        cx: fcx,
        cy: fcy,
        badge: transformMultiPolygon(s.badge, flipPt),
        icon: transformMultiPolygon(s.icon, flipPt),
        border: s.border ? transformMultiPolygon(s.border, flipPt) : undefined,
      };
    });
    if (symbolBounds) {
      finalSymbolBounds = {
        uMin: 2 * centerU - symbolBounds.uMax,
        uMax: 2 * centerU - symbolBounds.uMin,
        vMin: 2 * centerV - symbolBounds.vMax,
        vMax: 2 * centerV - symbolBounds.vMin,
      };
    }
  }

  return {
    safeRect: safe,
    text: finalText,
    textBounds: multiPolygonBounds(finalText),
    symbols: finalSymbols,
    symbolBounds: finalSymbolBounds,
    fontSizeMm: fontSize,
    warnings,
  };
}
