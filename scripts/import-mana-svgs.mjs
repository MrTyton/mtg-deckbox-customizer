#!/usr/bin/env node
// Imports the official MTG mana symbol glyphs (Scryfall card-symbol SVGs, cached in scripts/mana-svgs/)
// into flattened, clipped, unit-circle-normalized polygons -> src/data/mana-official.generated.ts
//
// Usage: node scripts/import-mana-svgs.mjs [--fetch]
//   --fetch  re-download the SVGs from https://svgs.scryfall.io/card-symbols/{W,U,B,R,G,C}.svg first
//
// Pipeline per symbol: keep only dark glyph <path>s (drop background circle) -> parse every SVG path
// command -> adaptive curve flattening -> Douglas-Peucker + dedupe -> evenodd compound handling via
// polygon-clipping xor -> Y flip -> bbox-center at origin -> uniform scale (max radius = FIT_RADIUS)
// -> final polygon-clipping normalisation (closed rings, outer CCW, holes CW) -> 5-decimal rounding.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import polygonClipping from 'polygon-clipping';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SVG_DIR = join(ROOT, 'scripts', 'mana-svgs');
const OUT = join(ROOT, 'src', 'data', 'mana-official.generated.ts');
const CODES = ['W', 'U', 'B', 'R', 'G', 'C'];

const FIT_RADIUS = 0.779; // < 0.78 so rounding/clipping never exceeds MAX_ICON_RADIUS
const FLATTEN_TOL = 0.0015; // unit-space chord tolerance
const SIMPLIFY_TOL = 0.0012; // Douglas-Peucker tolerance (unit space)
const MIN_VERTEX_DIST = 0.004; // merge vertices closer than this
const MIN_RING_AREA = 2e-5; // drop slivers/specks below this (unit^2)
/** Per-symbol size multiplier on top of "max radius = 0.78" (optical balance). */
const SIZE_BIAS = { W: 1, U: 1, B: 1, R: 1, G: 1, C: 1 };

if (process.argv.includes('--fetch')) {
  mkdirSync(SVG_DIR, { recursive: true });
  for (const c of CODES) {
    const r = await fetch(`https://svgs.scryfall.io/card-symbols/${c}.svg`);
    if (!r.ok) throw new Error(`fetch ${c}: ${r.status}`);
    writeFileSync(join(SVG_DIR, `${c}.svg`), await r.text());
  }
}

// ------------------------------------------------------------------ SVG path parsing

function tokenize(d) {
  const tokens = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  let m;
  while ((m = re.exec(d))) tokens.push(m[1] ? { cmd: m[1] } : { num: m[2] });
  return tokens;
}

/** Arc flags may be glued to following digits ("011"), so re-split the raw string when parsing arcs. */
function parsePath(d) {
  // custom scanner so arc flags are read as single chars
  let i = 0;
  const n = d.length;
  const isWs = (c) => c === ' ' || c === ',' || c === '\n' || c === '\r' || c === '\t';
  const skip = () => { while (i < n && isWs(d[i])) i++; };
  const readNum = () => {
    skip();
    const m = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(d.slice(i, i + 40));
    if (!m) throw new Error(`Bad number at ${i}: ${d.slice(i, i + 20)}`);
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const readFlag = () => { skip(); const c = d[i++]; if (c !== '0' && c !== '1') throw new Error('Bad arc flag'); return +c; };
  const hasNum = () => { skip(); return i < n && /[-.\d]/.test(d[i]); };

  const subpaths = [];
  let cur = null;
  let x = 0, y = 0, sx = 0, sy = 0;
  let lastCtrl = null; // for S/T reflection: {type:'C'|'Q', x, y}
  let cmd = null;
  const startSub = (px, py) => { cur = { pts: [[px, py]], closed: false }; subpaths.push(cur); sx = px; sy = py; };

  while (true) {
    skip();
    if (i >= n) break;
    if (/[A-Za-z]/.test(d[i])) cmd = d[i++];
    else if (!cmd) throw new Error('Path must start with a command');
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') {
      if (cur) { cur.closed = true; x = sx; y = sy; cur = null; }
      lastCtrl = null;
      continue;
    }
    const ensure = () => { if (!cur) startSub(x, y); };
    do {
      switch (C) {
        case 'M': {
          let nx = readNum(), ny = readNum();
          if (rel) { nx += x; ny += y; }
          x = nx; y = ny; startSub(x, y);
          cmd = rel ? 'l' : 'L'; // subsequent pairs are implicit lineto
          lastCtrl = null;
          break;
        }
        case 'L': { let nx = readNum(), ny = readNum(); if (rel) { nx += x; ny += y; } ensure(); cur.pts.push([nx, ny]); x = nx; y = ny; lastCtrl = null; break; }
        case 'H': { let nx = readNum(); if (rel) nx += x; ensure(); cur.pts.push([nx, y]); x = nx; lastCtrl = null; break; }
        case 'V': { let ny = readNum(); if (rel) ny += y; ensure(); cur.pts.push([x, ny]); y = ny; lastCtrl = null; break; }
        case 'C': {
          let x1 = readNum(), y1 = readNum(), x2 = readNum(), y2 = readNum(), nx = readNum(), ny = readNum();
          if (rel) { x1 += x; y1 += y; x2 += x; y2 += y; nx += x; ny += y; }
          ensure(); cur.pts.push({ c: [[x, y], [x1, y1], [x2, y2], [nx, ny]] });
          lastCtrl = { type: 'C', x: x2, y: y2 }; x = nx; y = ny; break;
        }
        case 'S': {
          let x2 = readNum(), y2 = readNum(), nx = readNum(), ny = readNum();
          if (rel) { x2 += x; y2 += y; nx += x; ny += y; }
          const x1 = lastCtrl && lastCtrl.type === 'C' ? 2 * x - lastCtrl.x : x;
          const y1 = lastCtrl && lastCtrl.type === 'C' ? 2 * y - lastCtrl.y : y;
          ensure(); cur.pts.push({ c: [[x, y], [x1, y1], [x2, y2], [nx, ny]] });
          lastCtrl = { type: 'C', x: x2, y: y2 }; x = nx; y = ny; break;
        }
        case 'Q': {
          let x1 = readNum(), y1 = readNum(), nx = readNum(), ny = readNum();
          if (rel) { x1 += x; y1 += y; nx += x; ny += y; }
          ensure(); cur.pts.push({ q: [[x, y], [x1, y1], [nx, ny]] });
          lastCtrl = { type: 'Q', x: x1, y: y1 }; x = nx; y = ny; break;
        }
        case 'T': {
          let nx = readNum(), ny = readNum();
          if (rel) { nx += x; ny += y; }
          const x1 = lastCtrl && lastCtrl.type === 'Q' ? 2 * x - lastCtrl.x : x;
          const y1 = lastCtrl && lastCtrl.type === 'Q' ? 2 * y - lastCtrl.y : y;
          ensure(); cur.pts.push({ q: [[x, y], [x1, y1], [nx, ny]] });
          lastCtrl = { type: 'Q', x: x1, y: y1 }; x = nx; y = ny; break;
        }
        case 'A': {
          const rx = readNum(), ry = readNum(), rot = readNum(), large = readFlag(), sweep = readFlag();
          let nx = readNum(), ny = readNum();
          if (rel) { nx += x; ny += y; }
          ensure(); cur.pts.push({ a: { x0: x, y0: y, rx, ry, rot, large, sweep, x1: nx, y1: ny } });
          x = nx; y = ny; lastCtrl = null; break;
        }
        default: throw new Error(`Unsupported command ${cmd}`);
      }
    } while (hasNum());
  }
  return subpaths;
}

// ------------------------------------------------------------------ flattening (SVG units; tol passed in svg units)

function flattenCubic(p0, p1, p2, p3, tol, out, depth = 0) {
  // flatness: max distance of control points from chord
  const dx = p3[0] - p0[0], dy = p3[1] - p0[1];
  const len = Math.hypot(dx, dy);
  const dist = (p) => (len < 1e-12 ? Math.hypot(p[0] - p0[0], p[1] - p0[1]) : Math.abs((p[0] - p0[0]) * dy - (p[1] - p0[1]) * dx) / len);
  if (depth > 16 || Math.max(dist(p1), dist(p2)) <= tol) { out.push(p3); return; }
  const m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const p01 = m(p0, p1), p12 = m(p1, p2), p23 = m(p2, p3);
  const p012 = m(p01, p12), p123 = m(p12, p23), mid = m(p012, p123);
  flattenCubic(p0, p01, p012, mid, tol, out, depth + 1);
  flattenCubic(mid, p123, p23, p3, tol, out, depth + 1);
}

function flattenArc(a, tol, out) {
  let { x0, y0, rx, ry, rot, large, sweep, x1, y1 } = a;
  if (rx === 0 || ry === 0) { out.push([x1, y1]); return; }
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (rot * Math.PI) / 180, cp = Math.cos(phi), sp = Math.sin(phi);
  const dx = (x0 - x1) / 2, dy = (y0 - y1) / 2;
  const xp = cp * dx + sp * dy, yp = -sp * dx + cp * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const den = rx * rx * yp * yp + ry * ry * xp * xp;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = (co * rx * yp) / ry, cyp = (-co * ry * xp) / rx;
  const cx = cp * cxp - sp * cyp + (x0 + x1) / 2, cy = sp * cxp + cp * cyp + (y0 + y1) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const th1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dth = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dth > 0) dth -= 2 * Math.PI;
  else if (sweep && dth < 0) dth += 2 * Math.PI;
  const rmax = Math.max(rx, ry);
  const step = tol >= rmax ? Math.PI / 2 : 2 * Math.acos(1 - tol / rmax);
  const nSeg = Math.max(2, Math.ceil(Math.abs(dth) / step));
  for (let k = 1; k <= nSeg; k++) {
    const t = th1 + (dth * k) / nSeg;
    const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
    out.push(k === nSeg ? [x1, y1] : [cp * ex - sp * ey + cx, sp * ex + cp * ey + cy]);
  }
}

function flattenSubpath(sub, tol) {
  const out = [];
  let last = null;
  for (const seg of sub.pts) {
    if (Array.isArray(seg)) { out.push(seg); last = seg; continue; }
    if (seg.c) flattenCubic(seg.c[0], seg.c[1], seg.c[2], seg.c[3], tol, out);
    else if (seg.q) {
      const [p0, p1, p2] = seg.q;
      const c1 = [p0[0] + (2 / 3) * (p1[0] - p0[0]), p0[1] + (2 / 3) * (p1[1] - p0[1])];
      const c2 = [p2[0] + (2 / 3) * (p1[0] - p2[0]), p2[1] + (2 / 3) * (p1[1] - p2[1])];
      flattenCubic(p0, c1, c2, p2, tol, out);
    } else if (seg.a) flattenArc(seg.a, tol, out);
    last = out[out.length - 1];
  }
  void last;
  return out;
}

// ------------------------------------------------------------------ ring cleanup

function dedupe(ring, minDist) {
  const out = [];
  for (const p of ring) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) >= minDist) out.push(p);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < minDist) out.pop();
  return out;
}

function rdp(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const [a, b] = [pts[0], pts[pts.length - 1]];
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
  let maxD = -1, idx = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = len < 1e-12 ? Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1]) : Math.abs((pts[i][0] - a[0]) * dy - (pts[i][1] - a[1]) * dx) / len;
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD <= eps) return [a, b];
  const l = rdp(pts.slice(0, idx + 1), eps), r = rdp(pts.slice(idx), eps);
  return l.slice(0, -1).concat(r);
}

function simplifyRing(ring, eps) {
  if (ring.length < 4) return ring;
  // anchor on the vertex farthest from vertex 0 so the closing seam is simplified properly
  let far = 0, fd = -1;
  for (let i = 1; i < ring.length; i++) {
    const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
    if (d > fd) { fd = d; far = i; }
  }
  const a = ring.slice(0, far + 1);
  const b = ring.slice(far).concat([ring[0]]);
  return rdp(a, eps).slice(0, -1).concat(rdp(b, eps).slice(0, -1));
}

const area = (ring) => {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
};

// ------------------------------------------------------------------ main pipeline

function glyphPaths(svg) {
  const out = [];
  const re = /<path\b[^>]*>/g;
  let m;
  while ((m = re.exec(svg))) {
    const tag = m[0];
    const fill = /fill=["']([^"']+)["']/.exec(tag)?.[1]?.toLowerCase();
    const d = /\sd=["']([^"']+)["']/.exec(tag)?.[1];
    if (!d || !fill) continue;
    if (fill === '#0d0f0f' || fill === '#000' || fill === '#000000') out.push(d);
    // anything else (pastel background discs, drop shadows) is intentionally skipped
  }
  return out;
}

function ringOf(sub, scale) {
  // SVG user units -> flatten with tolerance expressed in svg units
  const tolSvg = FLATTEN_TOL / scale;
  return flattenSubpath(sub, tolSvg);
}

const results = {};
const prelim = {};
for (const code of CODES) {
  const svg = readFileSync(join(SVG_DIR, `${code}.svg`), 'utf8');
  const ds = glyphPaths(svg);
  if (!ds.length) throw new Error(`${code}: no glyph path found`);
  // provisional scale: svg viewBox 100 maps radius 50 -> ~0.78 (only used for tolerances)
  const provScale = FIT_RADIUS / 50;
  let geom = null;
  for (const d of ds) {
    const subs = parsePath(d).filter((s) => s.pts.length > 1);
    const rings = subs.map((s) => dedupe(simplifyRing(dedupe(ringOf(s, provScale), MIN_VERTEX_DIST / provScale), SIMPLIFY_TOL / provScale), MIN_VERTEX_DIST / provScale));
    const polys = rings.filter((r) => r.length >= 3 && Math.abs(area(r)) > 1e-9).map((r) => [[...r, r[0]]]);
    // evenodd across the subpaths of one compound path (holes cut out)
    const x = polys.length === 1 ? polygonClipping.union(polys[0]) : polygonClipping.xor(polys[0], ...polys.slice(1));
    geom = geom ? polygonClipping.union(geom, x) : x;
  }
  prelim[code] = geom;
}

for (const code of CODES) {
  // flip Y (SVG down -> up) and compute bbox
  let geom = prelim[code].map((poly) => poly.map((ring) => ring.map(([x, y]) => [x, -y])));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const poly of geom) for (const [x, y] of poly[0]) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  let maxR = 0;
  for (const poly of geom) for (const [x, y] of poly[0]) maxR = Math.max(maxR, Math.hypot(x - cx, y - cy));
  const s = (FIT_RADIUS * SIZE_BIAS[code]) / maxR;
  geom = geom.map((poly) => poly.map((ring) => ring.map(([x, y]) => [(x - cx) * s, (y - cy) * s])));
  // final normalisation + sliver removal + rounding
  let norm = polygonClipping.union(geom);
  norm = norm
    .map((poly) => poly.filter((ring, i) => i === 0 || Math.abs(area(ring.slice(0, -1))) >= MIN_RING_AREA))
    .filter((poly) => Math.abs(area(poly[0].slice(0, -1))) >= MIN_RING_AREA)
    .map((poly) => poly.map((ring) => {
      const r = ring.slice(0, -1).map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
      const dd = dedupe(r, 1e-4);
      return [...dd, dd[0]];
    }));
  norm = polygonClipping.union(norm);
  let rings = 0, holes = 0, verts = 0, mr = 0;
  for (const poly of norm) {
    rings += poly.length; holes += poly.length - 1;
    for (const ring of poly) { verts += ring.length - 1; for (const [x, y] of ring) mr = Math.max(mr, Math.hypot(x, y)); }
  }
  results[code] = norm;
  console.log(`${code}: polygons=${norm.length} rings=${rings} holes=${holes} vertices=${verts} maxR=${mr.toFixed(4)} scale=${s.toFixed(5)} bboxW=${((maxX - minX) * s).toFixed(3)} bboxH=${((maxY - minY) * s).toFixed(3)}`);
}

const header = `// AUTO-GENERATED by scripts/import-mana-svgs.mjs — do not edit by hand.
// Source: official MTG card symbols, https://svgs.scryfall.io/card-symbols/{W,U,B,R,G,C}.svg (Scryfall),
// cached in scripts/mana-svgs/. Background discs removed; glyph flattened, centered at (0,0), Y-up,
// scaled so each glyph's max radius is ${FIT_RADIUS} (badge circle radius = 1).
import type { ColorMultiPolygon, ManaCode } from '../engine/mesh-types';

`;
const body = `export const OFFICIAL_ICON_POLYGONS: Record<ManaCode, ColorMultiPolygon> = ${JSON.stringify(results)} as unknown as Record<ManaCode, ColorMultiPolygon>;\n`;
writeFileSync(OUT, header + body);
console.log(`-> ${OUT}`);

