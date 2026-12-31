/**
 * Lid imprinter: replaces the flat outer face of the lid mesh with a
 * constrained-Delaunay triangulation whose triangles are colored per artwork
 * layer (mana symbol icons, badges, text, lid base color).
 *
 * The original boundary vertices of the flat face are reused untouched, so the
 * new face stitches seamlessly to the lid's bevel walls (no cracks/T-junctions).
 *
 * Work is done in model-space XY. Viewer-space artwork (u,v) maps to model XY by
 * worldX = -u, worldY = +v (see vector-layout.ts).
 */
import Delaunator from 'delaunator';
import Constrainautor from '@kninnug/constrainautor';
import polygonClipping from 'polygon-clipping';
import type opentype from 'opentype.js';
import type {
  ColorMultiPolygon,
  ColorPolygon,
  ColorRing,
  DeckboxConfig,
  DeckboxModelData,
  IndexedMesh,
  PaintedDeckboxResult,
} from './mesh-types';
import {
  cleanRing,
  computeInscribedRect,
  layoutLidArtwork,
  transformMultiPolygon,
  unionAll,
  viewerToWorld,
  type LidArtworkLayout,
  type ManaSymbolGeometryMap,
} from './vector-layout';

export const FLAT_Z_TOLERANCE = 0.06;
export const FLAT_NORMAL_Z = -0.9;
const ARTWORK_DEDUPE_MM = 1e-3;
const SPLIT_TOL_MM = 5e-4;

type Pt = [number, number];

export function normalizeHex(hex: string): string {
  let h = (hex ?? '').trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length === 8) h = h.slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return '#808080';
  return '#' + h.toUpperCase();
}

/* ------------------------------------------------------------------ */
/* Point in polygon                                                    */
/* ------------------------------------------------------------------ */

function pointInRing(x: number, y: number, ring: ColorRing): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

interface IndexedPolygon {
  rings: ColorRing[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function indexPolygons(mp: ColorMultiPolygon): IndexedPolygon[] {
  return mp.map((poly) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of poly[0]) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    return { rings: poly, minX, maxX, minY, maxY };
  });
}

function pointInIndexed(x: number, y: number, polys: IndexedPolygon[]): boolean {
  for (const p of polys) {
    if (x < p.minX || x > p.maxX || y < p.minY || y > p.maxY) continue;
    if (!pointInRing(x, y, p.rings[0])) continue;
    let inHole = false;
    for (let i = 1; i < p.rings.length; i++) {
      if (pointInRing(x, y, p.rings[i])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Spatial point index (dedupe within tolerance)                       */
/* ------------------------------------------------------------------ */

class PointIndex {
  readonly xs: number[] = [];
  readonly ys: number[] = [];
  private cells = new Map<string, number[]>();
  constructor(private tol: number) {}
  private key(cx: number, cy: number) {
    return cx + ',' + cy;
  }
  /** Add without dedupe */
  addRaw(x: number, y: number): number {
    const id = this.xs.length;
    this.xs.push(x);
    this.ys.push(y);
    const k = this.key(Math.floor(x / this.tol), Math.floor(y / this.tol));
    const arr = this.cells.get(k);
    if (arr) arr.push(id);
    else this.cells.set(k, [id]);
    return id;
  }
  find(x: number, y: number): number {
    const cx = Math.floor(x / this.tol);
    const cy = Math.floor(y / this.tol);
    let best = -1;
    let bestD = this.tol * this.tol;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const arr = this.cells.get(this.key(cx + dx, cy + dy));
        if (!arr) continue;
        for (const id of arr) {
          const ddx = this.xs[id] - x;
          const ddy = this.ys[id] - y;
          const d = ddx * ddx + ddy * ddy;
          if (d <= bestD) {
            bestD = d;
            best = id;
          }
        }
      }
    }
    return best;
  }
  addOrFind(x: number, y: number): number {
    const f = this.find(x, y);
    return f >= 0 ? f : this.addRaw(x, y);
  }
}

/* ------------------------------------------------------------------ */
/* Flat face extraction                                                */
/* ------------------------------------------------------------------ */

export interface FlatFace {
  /** triangle indices (into mesh triangles, triangle number) that form the flat face */
  flatTriangleIds: Set<number>;
  /** closed loops of ORIGINAL vertex indices */
  loops: number[][];
}

export function extractFlatFace(mesh: IndexedMesh, faceZ: number): FlatFace {
  const v = mesh.vertices;
  const t = mesh.triangles;
  const nTri = t.length / 3;
  const flat = new Set<number>();
  for (let i = 0; i < nTri; i++) {
    const a = t[i * 3];
    const b = t[i * 3 + 1];
    const c = t[i * 3 + 2];
    if (
      Math.abs(v[a * 3 + 2] - faceZ) >= FLAT_Z_TOLERANCE ||
      Math.abs(v[b * 3 + 2] - faceZ) >= FLAT_Z_TOLERANCE ||
      Math.abs(v[c * 3 + 2] - faceZ) >= FLAT_Z_TOLERANCE
    )
      continue;
    const ux = v[b * 3] - v[a * 3];
    const uy = v[b * 3 + 1] - v[a * 3 + 1];
    const uz = v[b * 3 + 2] - v[a * 3 + 2];
    const wx = v[c * 3] - v[a * 3];
    const wy = v[c * 3 + 1] - v[a * 3 + 1];
    const wz = v[c * 3 + 2] - v[a * 3 + 2];
    const nx = uy * wz - uz * wy;
    const ny = uz * wx - ux * wz;
    const nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) continue;
    if (nz / len < FLAT_NORMAL_Z) flat.add(i);
  }

  // directed edges
  const edgeKey = (p: number, q: number) => p * 4294967296 + q;
  const directed = new Set<number>();
  for (const i of flat) {
    const a = t[i * 3];
    const b = t[i * 3 + 1];
    const c = t[i * 3 + 2];
    directed.add(edgeKey(a, b));
    directed.add(edgeKey(b, c));
    directed.add(edgeKey(c, a));
  }
  const boundaryByStart = new Map<number, number[]>();
  const addB = (p: number, q: number) => {
    if (directed.has(edgeKey(q, p))) return;
    const arr = boundaryByStart.get(p);
    if (arr) arr.push(q);
    else boundaryByStart.set(p, [q]);
  };
  for (const i of flat) {
    const a = t[i * 3];
    const b = t[i * 3 + 1];
    const c = t[i * 3 + 2];
    addB(a, b);
    addB(b, c);
    addB(c, a);
  }
  const loops: number[][] = [];
  for (const [start] of boundaryByStart) {
    while ((boundaryByStart.get(start)?.length ?? 0) > 0) {
      const loop: number[] = [start];
      let cur = start;
      for (;;) {
        const outs = boundaryByStart.get(cur);
        if (!outs || outs.length === 0) break; // open chain (should not happen)
        const nxt = outs.pop()!;
        if (nxt === start) break;
        loop.push(nxt);
        cur = nxt;
        if (loop.length > 10_000_000) break;
      }
      if (loop.length >= 3) loops.push(loop);
    }
  }
  return { flatTriangleIds: flat, loops };
}

/* ------------------------------------------------------------------ */
/* Artwork layers                                                      */
/* ------------------------------------------------------------------ */

export interface PaintLayer {
  color: string;
  polygons: ColorMultiPolygon; // model XY, disjoint from other layers
}

/** Build disjoint, same-color-merged layers (model XY) in priority order. */
export function buildPaintLayers(
  layout: LidArtworkLayout,
  config: DeckboxConfig,
): { layers: PaintLayer[]; faceDefaultColor: string } {
  const toWorld = (mp: ColorMultiPolygon) => transformMultiPolygon(mp, (u, v) => viewerToWorld(u, v));
  const lidColor = normalizeHex(config.lidColor);

  const iconParts: { color: string; mp: ColorMultiPolygon }[] = [];
  const badgeDiscs: ColorMultiPolygon[] = [];
  const borderDiscs: Array<{ color: string; mp: ColorMultiPolygon } | null> = [];
  const allIcons: ColorPolygon[] = [];
  for (const s of layout.symbols) {
    const icon = toWorld(s.icon);
    for (const p of icon) allIcons.push(p);
    iconParts.push({ color: normalizeHex(s.spec.iconColor), mp: icon });
    badgeDiscs.push(toWorld(s.badge));
    borderDiscs.push(
      s.border && s.borderColor
        ? { color: normalizeHex(s.borderColor), mp: toWorld(s.border) }
        : null,
    );
  }
  const iconUnion: ColorMultiPolygon = unionAll(allIcons);
  const allBadgePolys: ColorPolygon[] = [];
  for (const d of badgeDiscs) for (const p of d) allBadgePolys.push(p);
  const badgeAndIconUnion: ColorMultiPolygon = unionAll([...allIcons, ...allBadgePolys]);

  const allFootprintPolys: ColorPolygon[] = [...allIcons, ...allBadgePolys];
  for (const b of borderDiscs) {
    if (b) for (const p of b.mp) allFootprintPolys.push(p);
  }
  const footprintUnion: ColorMultiPolygon = unionAll(allFootprintPolys);

  // Strict painter's order: icon > badge > border > text > lidColor
  const ordered: { color: string; mp: ColorMultiPolygon }[] = [];
  for (const ip of iconParts) ordered.push({ color: ip.color, mp: ip.mp });
  layout.symbols.forEach((s, i) => {
    let badge = badgeDiscs[i];
    if (iconUnion.length > 0) badge = polygonClipping.difference(badge, iconUnion);
    ordered.push({ color: normalizeHex(s.spec.badgeColor), mp: badge });
  });
  borderDiscs.forEach((bd) => {
    if (!bd) return;
    let ring = bd.mp;
    if (badgeAndIconUnion.length > 0) ring = polygonClipping.difference(ring, badgeAndIconUnion);
    ordered.push({ color: bd.color, mp: ring });
  });
  if (layout.text.length > 0) {
    let text = toWorld(layout.text);
    if (footprintUnion.length > 0) text = polygonClipping.difference(text, footprintUnion);
    ordered.push({ color: normalizeHex(config.textColor), mp: text });
  }

  const byColor = new Map<string, ColorPolygon[]>();
  for (const o of ordered) {
    if (o.color === lidColor) continue; // identical to base: no need to carve out
    if (o.mp.length === 0) continue;
    const arr = byColor.get(o.color) ?? [];
    for (const p of o.mp) arr.push(p);
    byColor.set(o.color, arr);
  }
  const layers: PaintLayer[] = [];
  for (const [color, polys] of byColor) {
    const merged = polys.length === 1 ? polygonClipping.union(polys[0]) : unionAll(polys);
    if (merged.length > 0) layers.push({ color, polygons: merged });
  }
  return { layers, faceDefaultColor: lidColor };
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

function copyMeshWithColor(mesh: IndexedMesh, colorIndex: number): IndexedMesh {
  const nTri = mesh.triangles.length / 3;
  return {
    vertices: new Float32Array(mesh.vertices),
    triangles: new Uint32Array(mesh.triangles),
    triangleColors: new Uint16Array(nTri).fill(colorIndex),
  };
}

export function imprintDeckbox(
  model: DeckboxModelData,
  config: DeckboxConfig,
  font: opentype.Font,
  symbolGeometry?: ManaSymbolGeometryMap,
): PaintedDeckboxResult {
  const warnings: string[] = [];
  const palette: string[] = [];
  const paletteIdx = (hex: string) => {
    const h = normalizeHex(hex);
    let i = palette.indexOf(h);
    if (i < 0) {
      i = palette.length;
      palette.push(h);
    }
    return i;
  };
  const caseIdx = paletteIdx(config.caseColor);
  const lidIdx = paletteIdx(config.lidColor);
  const claspIdx = paletteIdx(config.claspColor);

  const base = copyMeshWithColor(model.base, caseIdx);
  const latch = copyMeshWithColor(model.latch, claspIdx);

  const lidIn = model.lid;
  const faceZ = model.lidFace.z;
  const flat = extractFlatFace(lidIn, faceZ);
  const faceRingsForRect: ColorRing[] = flat.loops.map((loop) =>
    loop.map((oi) => [lidIn.vertices[oi * 3], lidIn.vertices[oi * 3 + 1]] as Pt),
  );
  const faceRect = computeInscribedRect(faceRingsForRect) ?? undefined;
  const layout = layoutLidArtwork(config, font, model.lidFace, { symbolGeometry, faceRect });
  warnings.push(...layout.warnings);
  const { layers } = buildPaintLayers(layout, config);
  const layerIdx = layers.map((l) => paletteIdx(l.color));
  const indexedLayers = layers.map((l) => indexPolygons(l.polygons));

  const nOrigTri = lidIn.triangles.length / 3;
  const origV = lidIn.vertices;

  if (flat.loops.length === 0 || flat.flatTriangleIds.size === 0) {
    warnings.push('Could not find the flat outer face of the lid; lid left unpainted.');
    const lid = copyMeshWithColor(lidIn, lidIdx);
    return finish(base, lid, latch, palette, model, warnings, nOrigTri);
  }

  /* ---- points: boundary vertices first (original indices preserved) ---- */
  const localToOrig: number[] = [];
  const origToLocal = new Map<number, number>();
  const xs: number[] = [];
  const ys: number[] = [];
  const pidx = new PointIndex(ARTWORK_DEDUPE_MM);
  const boundaryLoopsLocal: number[][] = [];
  for (const loop of flat.loops) {
    const ll: number[] = [];
    for (const oi of loop) {
      let li = origToLocal.get(oi);
      if (li === undefined) {
        li = pidx.addRaw(origV[oi * 3], origV[oi * 3 + 1]);
        origToLocal.set(oi, li);
        localToOrig[li] = oi;
      }
      ll.push(li);
    }
    boundaryLoopsLocal.push(ll);
  }
  const nBoundary = pidx.xs.length;

  const faceRings: ColorRing[] = boundaryLoopsLocal.map((ll) => ll.map((li) => [pidx.xs[li], pidx.ys[li]] as Pt));

  // constraint edge set
  const edgeSet = new Set<number>();
  const edgeList: [number, number][] = [];
  const BIG = 1 << 26;
  const addEdge = (a: number, b: number) => {
    if (a === b) return;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const k = lo * BIG + hi;
    if (edgeSet.has(k)) return;
    edgeSet.add(k);
    edgeList.push([lo, hi]);
  };
  // boundary edges are added after splitting step for artwork; keep list separately
  const boundaryEdges: [number, number][] = [];
  for (const ll of boundaryLoopsLocal) {
    for (let i = 0; i < ll.length; i++) boundaryEdges.push([ll[i], ll[(i + 1) % ll.length]]);
  }

  /* ---- artwork points & raw edges ---- */
  const rawArtEdges: [number, number][] = [];
  for (const layer of layers) {
    for (const poly of layer.polygons) {
      for (const ring of poly) {
        const open = cleanRing(ring, 1e-9);
        if (open.length < 3) continue;
        const ids: number[] = [];
        for (const p of open) {
          const id = pidx.addOrFind(p[0], p[1]);
          if (ids.length === 0 || ids[ids.length - 1] !== id) ids.push(id);
        }
        while (ids.length > 1 && ids[0] === ids[ids.length - 1]) ids.pop();
        if (ids.length < 3) continue;
        for (let i = 0; i < ids.length; i++) rawArtEdges.push([ids[i], ids[(i + 1) % ids.length]]);
      }
    }
  }

  // Frame points so no real vertex lies on the convex hull (robust against collinear hull points)
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < nBoundary; i++) {
    minX = Math.min(minX, pidx.xs[i]);
    maxX = Math.max(maxX, pidx.xs[i]);
    minY = Math.min(minY, pidx.ys[i]);
    maxY = Math.max(maxY, pidx.ys[i]);
  }
  const pad = 25;
  const nReal = pidx.xs.length;
  const frame: Pt[] = [
    [minX - pad, minY - pad],
    [maxX + pad, minY - pad - 3],
    [maxX + pad + 2, maxY + pad],
    [minX - pad - 3, maxY + pad + 1],
  ];
  for (const f of frame) {
    xs.push(f[0]);
    ys.push(f[1]);
  }
  const allX = pidx.xs.concat(xs);
  const allY = pidx.ys.concat(ys);
  const nAll = allX.length;

  /* ---- split edges at collinear touching points ---- */
  const order = Array.from({ length: nReal }, (_, i) => i).sort((a, b) => allX[a] - allX[b]);
  const sortedX = order.map((i) => allX[i]);
  const lowerBound = (x: number) => {
    let lo = 0;
    let hi = sortedX.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sortedX[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const splitEdge = (a: number, b: number): number[] => {
    const ax = allX[a];
    const ay = allY[a];
    const bx = allX[b];
    const by = allY[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return [a, b];
    const loX = Math.min(ax, bx) - SPLIT_TOL_MM;
    const hiX = Math.max(ax, bx) + SPLIT_TOL_MM;
    const loY = Math.min(ay, by) - SPLIT_TOL_MM;
    const hiY = Math.max(ay, by) + SPLIT_TOL_MM;
    const hits: { id: number; t: number }[] = [];
    for (let k = lowerBound(loX); k < order.length && sortedX[k] <= hiX; k++) {
      const id = order[k];
      if (id === a || id === b) continue;
      const py = allY[id];
      if (py < loY || py > hiY) continue;
      const px = allX[id];
      const t = ((px - ax) * dx + (py - ay) * dy) / len2;
      if (t <= 0 || t >= 1) continue;
      const qx = ax + t * dx;
      const qy = ay + t * dy;
      if ((px - qx) * (px - qx) + (py - qy) * (py - qy) <= SPLIT_TOL_MM * SPLIT_TOL_MM) hits.push({ id, t });
    }
    if (hits.length === 0) return [a, b];
    hits.sort((p, q) => p.t - q.t);
    return [a, ...hits.map((h) => h.id), b];
  };
  for (const [a, b] of boundaryEdges) {
    const chain = splitEdge(a, b);
    if (chain.length > 2) warnings.push('Artwork touches the lid face boundary; seam may not be watertight.');
    for (let i = 0; i + 1 < chain.length; i++) addEdge(chain[i], chain[i + 1]);
  }
  for (const [a, b] of rawArtEdges) {
    const chain = splitEdge(a, b);
    for (let i = 0; i + 1 < chain.length; i++) addEdge(chain[i], chain[i + 1]);
  }

  /* ---- CDT ---- */
  const coords = new Float64Array(nAll * 2);
  for (let i = 0; i < nAll; i++) {
    coords[i * 2] = allX[i];
    coords[i * 2 + 1] = allY[i];
  }
  const del = new Delaunator(coords);
  const con = new Constrainautor(del);
  let failed = 0;
  for (const [a, b] of edgeList) {
    try {
      con.constrainOne(a, b);
    } catch (e) {
      failed++;
      if (failed <= 3) console.warn('[lid-imprinter] constrainOne failed:', (e as Error).message);
    }
  }
  if (failed > 0) warnings.push(`${failed} artwork edge(s) could not be constrained; edges may be slightly jagged.`);
  const untri: number[] = (con as unknown as { untriangulatedPoints?: () => number[] }).untriangulatedPoints?.() ?? [];
  const lostReal = untri.filter((i) => i < nReal);
  if (lostReal.length > 0) warnings.push(`${lostReal.length} point(s) could not be triangulated.`);

  /* ---- filter + color triangles ---- */
  const faceIndexed = indexPolygons(
    // even-odd across all loops: build as separate "polygons" and rely on xor semantic via counting
    [],
  );
  void faceIndexed;
  const insideFace = (x: number, y: number) => {
    let c = 0;
    for (const r of faceRings) if (pointInRing(x, y, r)) c++;
    return (c & 1) === 1;
  };

  const newTris: number[] = []; // in "local" indices
  const newCols: number[] = [];
  const tri = del.triangles;
  for (let i = 0; i < tri.length; i += 3) {
    const a = tri[i];
    const b = tri[i + 1];
    const c = tri[i + 2];
    if (a >= nReal || b >= nReal || c >= nReal) continue;
    const cx = (allX[a] + allX[b] + allX[c]) / 3;
    const cy = (allY[a] + allY[b] + allY[c]) / 3;
    if (!insideFace(cx, cy)) continue;
    const cross = (allX[b] - allX[a]) * (allY[c] - allY[a]) - (allY[b] - allY[a]) * (allX[c] - allX[a]);
    // outward normal must be -Z => cross (z of normal) must be < 0
    if (cross > 0) newTris.push(a, c, b);
    else newTris.push(a, b, c);
    let col = lidIdx;
    for (let li = 0; li < indexedLayers.length; li++) {
      if (pointInIndexed(cx, cy, indexedLayers[li])) {
        col = layerIdx[li];
        break;
      }
    }
    newCols.push(col);
  }

  /* ---- assemble lid mesh ---- */
  const outVerts: number[] = [];
  const remap = new Map<number, number>(); // original vertex index -> new index
  const getOrig = (oi: number) => {
    let ni = remap.get(oi);
    if (ni === undefined) {
      ni = outVerts.length / 3;
      outVerts.push(origV[oi * 3], origV[oi * 3 + 1], origV[oi * 3 + 2]);
      remap.set(oi, ni);
    }
    return ni;
  };
  const newLocalMap = new Map<number, number>();
  const getLocal = (li: number) => {
    if (li < nBoundary) return getOrig(localToOrig[li]);
    let ni = newLocalMap.get(li);
    if (ni === undefined) {
      ni = outVerts.length / 3;
      outVerts.push(allX[li], allY[li], faceZ);
      newLocalMap.set(li, ni);
    }
    return ni;
  };
  const outTris: number[] = [];
  const outCols: number[] = [];
  const lt = lidIn.triangles;
  for (let i = 0; i < nOrigTri; i++) {
    if (flat.flatTriangleIds.has(i)) continue;
    outTris.push(getOrig(lt[i * 3]), getOrig(lt[i * 3 + 1]), getOrig(lt[i * 3 + 2]));
    outCols.push(lidIdx);
  }
  for (let i = 0; i < newTris.length; i += 3) {
    outTris.push(getLocal(newTris[i]), getLocal(newTris[i + 1]), getLocal(newTris[i + 2]));
  }
  for (const c of newCols) outCols.push(c);

  const lid: IndexedMesh = {
    vertices: new Float32Array(outVerts),
    triangles: new Uint32Array(outTris),
    triangleColors: new Uint16Array(outCols),
  };
  return finish(base, lid, latch, palette, model, warnings, nOrigTri);
}

function finish(
  base: IndexedMesh,
  lid: IndexedMesh,
  latch: IndexedMesh,
  palette: string[],
  model: DeckboxModelData,
  warnings: string[],
  lidOriginalTriangles: number,
): PaintedDeckboxResult {
  return {
    modelId: model.id,
    base,
    lid,
    latch,
    palette,
    stats: {
      baseTriangles: base.triangles.length / 3,
      lidOriginalTriangles,
      lidPaintedTriangles: lid.triangles.length / 3,
      latchTriangles: latch.triangles.length / 3,
      uniqueColors: palette.length,
      warnings,
    },
  };
}
