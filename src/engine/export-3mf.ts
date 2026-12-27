import { zipSync, strToU8 } from 'fflate';
import type { DeckboxModelId, IndexedMesh, PaintedDeckboxResult } from './mesh-types';

export interface PlateItem {
  name: string;
  mesh: IndexedMesh;
  tx: number;
  ty: number;
  tz: number;
}

/** Center of the print bed (Bambu Lab 256x256 mm). */
export const PRINT_BED_CENTER_X = 128;
export const PRINT_BED_CENTER_Y = 128;
export const PRINT_PART_GAP_MM = 10;

function bounds(mesh: IndexedMesh) {
  const v = mesh.vertices;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < v.length; i += 3) {
    if (v[i] < minX) minX = v[i];
    if (v[i] > maxX) maxX = v[i];
    if (v[i + 1] < minY) minY = v[i + 1];
    if (v[i + 1] > maxY) maxY = v[i + 1];
    if (v[i + 2] < minZ) minZ = v[i + 2];
    if (v[i + 2] > maxZ) maxZ = v[i + 2];
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

type Part = 'Base' | 'Lid' | 'Latch';
type Rot = (x: number, y: number, z: number) => [number, number, number];

/**
 * Per-model print orientation (proper rotations, det = +1, so winding is preserved).
 * Matches the reference 3MF build transforms.
 *  - Base  +90 deg about X : (x, y, z) -> (x, -z, y)   (all models except `snapbox-one`)
 *  - Latch +90 deg about Y : (x, y, z) -> (-z, y, x)   (all `snapbox-pro-*` models)
 *  - Lid is never rotated (its outer painted face is already the lowest Z face).
 */
const BASE_ROT: Rot = (x, y, z) => [x, -z, y];
const LATCH_ROT: Rot = (x, y, z) => [-z, y, x];
export const PRINT_ORIENTATIONS: Record<DeckboxModelId, Partial<Record<Part, Rot>>> = {
  'snapbox-one': {},
  'snapbox-one-toploader': { Base: BASE_ROT },
  'snapbox-one-none': { Base: BASE_ROT },
  'snapbox-pro-token': { Base: BASE_ROT, Latch: LATCH_ROT },
  'snapbox-pro-toploader': { Base: BASE_ROT, Latch: LATCH_ROT },
  'snapbox-pro-none': { Base: BASE_ROT, Latch: LATCH_ROT },
};

function rotateMesh(mesh: IndexedMesh, rot: Rot): IndexedMesh {
  const v = mesh.vertices;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i += 3) {
    const [x, y, z] = rot(v[i], v[i + 1], v[i + 2]);
    out[i] = x;
    out[i + 1] = y;
    out[i + 2] = z;
  }
  return { vertices: out, triangles: mesh.triangles, triangleColors: mesh.triangleColors };
}

/**
 * Lay Base, Lid and Latch flat on the bed (per-model print orientation applied and baked into
 * the returned meshes, then minZ -> 0), centered on the bed in X and stacked along Y with a
 * 10 mm gap. The lid's outer (painted) face is its lowest Z face and sits on the bed.
 */
export function buildPrintPlateTransforms(result: PaintedDeckboxResult): PlateItem[] {
  const orient = PRINT_ORIENTATIONS[result.modelId] ?? {};
  const raw: { name: Part; mesh: IndexedMesh }[] = [
    { name: 'Base', mesh: result.base },
    { name: 'Lid', mesh: result.lid },
    { name: 'Latch', mesh: result.latch },
  ];
  const parts = raw.map((p) => {
    const rot = orient[p.name];
    return { name: p.name, mesh: rot ? rotateMesh(p.mesh, rot) : p.mesh };
  });
  const bbs = parts.map((p) => bounds(p.mesh));
  const totalDepth =
    bbs.reduce((s, b) => s + (b.maxY - b.minY), 0) + PRINT_PART_GAP_MM * (parts.length - 1);
  let cursorY = PRINT_BED_CENTER_Y - totalDepth / 2;
  return parts.map((p, i) => {
    const b = bbs[i];
    const item: PlateItem = {
      name: p.name,
      mesh: p.mesh,
      tx: round(PRINT_BED_CENTER_X - (b.minX + b.maxX) / 2),
      ty: round(cursorY - b.minY),
      tz: round(-b.minZ),
    };
    cursorY += b.maxY - b.minY + PRINT_PART_GAP_MM;
    return item;
  });
}

const LID_ASSEMBLED_ROT: Rot = (x, y, z) => [x, -y, -z];
const ONE_LATCH_ASSEMBLED_ROT: Rot = (x, y, z) => [x, z, -y];

function negXSliceStats(mesh: IndexedMesh, xThreshold: number) {
  const v = mesh.vertices;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let found = false;
  for (let i = 0; i < v.length; i += 3) {
    if (v[i] <= xThreshold) {
      found = true;
      if (v[i + 1] < minY) minY = v[i + 1];
      if (v[i + 1] > maxY) maxY = v[i + 1];
      if (v[i + 2] < minZ) minZ = v[i + 2];
      if (v[i + 2] > maxZ) maxZ = v[i + 2];
    }
  }
  return found ? { minY, maxY, minZ, maxZ } : null;
}

/**
 * Assemble Base, Lid, and Latch into a closed deckbox centered around X=0, Y=0
 * with Base resting at z = 0, Lid flipped 180 deg about X so the painted top face
 * faces +Z, and Latch seated vertically on the -X clasp side.
 * All rotations are proper (det = +1) and baked into the returned meshes.
 */
export function buildAssembledTransforms(result: PaintedDeckboxResult): PlateItem[] {
  const baseRot = PRINT_ORIENTATIONS[result.modelId]?.Base;
  const baseMesh = baseRot ? rotateMesh(result.base, baseRot) : result.base;
  const baseB = bounds(baseMesh);
  const baseTx = round(-(baseB.minX + baseB.maxX) / 2);
  const baseTy = round(-(baseB.minY + baseB.maxY) / 2);
  const baseTz = round(-baseB.minZ);

  const lidMesh = rotateMesh(result.lid, LID_ASSEMBLED_ROT);
  const lidB = bounds(lidMesh);
  const lidTx = round(-(lidB.minX + lidB.maxX) / 2);
  const lidTy = round(-(lidB.minY + lidB.maxY) / 2);
  // Base top rim sits 5 mm below baseB.maxZ (hinge ear top); Lid bottom rim sits 5 mm above lidB.minZ.
  const lidTz = round(baseTz + (baseB.maxZ - 5.0) - (lidB.minZ + 5.0));

  const isPro = result.modelId.startsWith('snapbox-pro');
  const latchMesh = isPro ? result.latch : rotateMesh(result.latch, ONE_LATCH_ASSEMBLED_ROT);
  const latchB = bounds(latchMesh);

  const baseNegX = negXSliceStats(baseMesh, baseB.minX + 6.5);
  const lidNegX = negXSliceStats(lidMesh, lidB.minX + 6.5);
  const claspCenterY = baseNegX ? (baseNegX.minY + baseNegX.maxY) / 2 + baseTy : 0;
  const claspMinZ = baseNegX ? baseNegX.minZ + baseTz : baseTz + baseB.maxZ - 24;
  const claspMaxZ = lidNegX ? lidNegX.maxZ + lidTz : lidTz + lidB.maxZ - 5;

  const latchTx = round(baseB.minX + baseTx + 1.0 - (latchB.minX + latchB.maxX) / 2);
  const latchTy = round(claspCenterY - (latchB.minY + latchB.maxY) / 2);
  const latchTz = round((claspMinZ + claspMaxZ) / 2 - (latchB.minZ + latchB.maxZ) / 2);

  return [
    { name: 'Base', mesh: baseMesh, tx: baseTx, ty: baseTy, tz: baseTz },
    { name: 'Lid', mesh: lidMesh, tx: lidTx, ty: lidTy, tz: lidTz },
    { name: 'Latch', mesh: latchMesh, tx: latchTx, ty: latchTy, tz: latchTz },
  ];
}

function round(n: number) {
  return Math.round(n * 10000) / 10000;
}

function fmt(n: number) {
  const s = (Math.round(n * 100000) / 100000).toString();
  return s === '-0' ? '0' : s;
}

function meshXml(mesh: IndexedMesh, colorMap?: number[]): string {
  const v = mesh.vertices;
  const t = mesh.triangles;
  const cols = mesh.triangleColors;
  const parts: string[] = ['<mesh><vertices>'];
  for (let i = 0; i < v.length; i += 3) {
    parts.push(`<vertex x="${fmt(v[i])}" y="${fmt(v[i + 1])}" z="${fmt(v[i + 2])}"/>`);
  }
  parts.push('</vertices><triangles>');
  for (let i = 0; i < t.length / 3; i++) {
    const raw = cols ? cols[i] : 0;
    const c = colorMap ? colorMap[raw] : raw;
    parts.push(
      `<triangle v1="${t[i * 3]}" v2="${t[i * 3 + 1]}" v3="${t[i * 3 + 2]}" pid="1" p1="${c}" p2="${c}" p3="${c}"/>`,
    );
  }
  parts.push('</triangles></mesh>');
  return parts.join('');
}

function escapeXml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

interface BuildObject {
  name: string;
  mesh: IndexedMesh;
  colorMap?: number[];
  tx: number;
  ty: number;
  tz: number;
}

/** Package objects + unified palette into a geometry-only 3MF: only the 3 required entries. */
function package3MF(objs: BuildObject[], palette: string[], title: string): Uint8Array {
  const colorGroup = palette.map((h) => `<m:color color="${h.toUpperCase()}FF"/>`).join('');
  const objects = objs
    .map(
      (o, i) =>
        `<object id="${i + 1}" type="model" name="${escapeXml(o.name)}">${meshXml(o.mesh, o.colorMap)}</object>`,
    )
    .join('');
  const build = objs
    .map(
      (o, i) =>
        `<item objectid="${i + 1}" transform="1 0 0 0 1 0 0 0 1 ${fmt(o.tx)} ${fmt(o.ty)} ${fmt(o.tz)}"/>`,
    )
    .join('');
  const model =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">` +
    `<metadata name="Title">${escapeXml(title)}</metadata>` +
    `<metadata name="Application">MTG Deckbox Customizer</metadata>` +
    `<resources><m:colorgroup id="1">${colorGroup}</m:colorgroup>${objects}</resources>` +
    `<build>${build}</build></model>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>` +
    `</Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>` +
    `</Relationships>`;

  return zipSync(
    {
      '[Content_Types].xml': strToU8(contentTypes),
      '_rels/.rels': strToU8(rels),
      '3D/3dmodel.model': strToU8(model),
    },
    { level: 6 },
  );
}

/** Geometry-only 3MF: [Content_Types].xml, _rels/.rels, 3D/3dmodel.model. No slicer settings. */
export function exportGeometryOnly3MF(result: PaintedDeckboxResult, modelName: string): Uint8Array {
  const items = buildPrintPlateTransforms(result);
  return package3MF(
    items.map((it) => ({ name: it.name, mesh: it.mesh, tx: it.tx, ty: it.ty, tz: it.tz })),
    result.palette,
    modelName,
  );
}

/* ------------------------------------------------------------------ */
/* Batch export                                                        */
/* ------------------------------------------------------------------ */

export type BatchExportEntry = { label: string; result: PaintedDeckboxResult };

export const BATCH_BOX_GAP_X_MM = 20;

/**
 * One combined geometry-only 3MF containing every queued box (3 objects each),
 * a single unified color group, each box in its own X column (20 mm gaps), parts of
 * each box stacked along Y with 10 mm gaps, all resting at z = 0.
 */
export function exportBatchGeometryOnly3MF(entries: BatchExportEntry[], batchName = 'Deckbox batch'): Uint8Array {
  if (!entries || entries.length === 0) throw new Error('Batch export needs at least one deckbox.');
  const palette: string[] = [];
  const paletteIndex = (hex: string) => {
    const h = hex.toUpperCase();
    let i = palette.indexOf(h);
    if (i < 0) {
      i = palette.length;
      palette.push(h);
    }
    return i;
  };
  const boxes = entries.map((e) => {
    const items = buildPrintPlateTransforms(e.result);
    const colorMap = e.result.palette.map(paletteIndex);
    let minX = Infinity;
    let maxX = -Infinity;
    for (const it of items) {
      const b = bounds(it.mesh);
      minX = Math.min(minX, b.minX + it.tx);
      maxX = Math.max(maxX, b.maxX + it.tx);
    }
    return { entry: e, items, colorMap, minX, width: maxX - minX };
  });
  const totalWidth = boxes.reduce((s, b) => s + b.width, 0) + BATCH_BOX_GAP_X_MM * (boxes.length - 1);
  let cursorX = PRINT_BED_CENTER_X - totalWidth / 2;
  const objs: BuildObject[] = [];
  for (const box of boxes) {
    const dx = cursorX - box.minX;
    for (const it of box.items) {
      objs.push({
        name: `${box.entry.label} - ${it.name}`,
        mesh: it.mesh,
        colorMap: box.colorMap,
        tx: round(it.tx + dx),
        ty: it.ty,
        tz: it.tz,
      });
    }
    cursorX += box.width + BATCH_BOX_GAP_X_MM;
  }
  return package3MF(objs, palette, batchName);
}

function sanitizeFileName(label: string): string {
  const s = label
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.]+$/g, '')
    .slice(0, 80)
    .trim();
  return s.length > 0 ? s : 'deckbox';
}

export interface BatchBundleOptions {
  entries: BatchExportEntry[];
  batchName: string;
  filamentChecklistText: string;
  summaryPng: Uint8Array;
}

/**
 * One zip containing:
 *   deckbox-batch-combined.3mf   (all boxes laid out on one plate, unified color group)
 *   batch-summary.png            (stored, byte-for-byte)
 *   batch-filaments.txt          (UTF-8)
 *   boxes/<label>.3mf            (each box on its own; duplicate labels get -2, -3, ...)
 */
export function exportBatchBundle(options: BatchBundleOptions): Uint8Array {
  const { entries, batchName, filamentChecklistText, summaryPng } = options;
  if (!entries || entries.length === 0) throw new Error('Batch export needs at least one deckbox.');
  if (!summaryPng || summaryPng.length === 0) throw new Error('Batch export needs a non-empty summary PNG.');
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    'deckbox-batch-combined.3mf': [exportBatchGeometryOnly3MF(entries, batchName), { level: 0 }],
    'batch-summary.png': [summaryPng, { level: 0 }],
    'batch-filaments.txt': strToU8(filamentChecklistText),
  };
  const used = new Set<string>();
  for (const e of entries) {
    const base = sanitizeFileName(e.label);
    let name = base;
    let n = 2;
    while (used.has(name.toLowerCase())) name = base + '-' + n++;
    used.add(name.toLowerCase());
    files['boxes/' + name + '.3mf'] = [exportGeometryOnly3MF(e.result, e.label), { level: 0 }];
  }
  return zipSync(files as Parameters<typeof zipSync>[0], { level: 6 });
}

/* ------------------------------------------------------------------ */
/* Multi-run (<= 9-color AMS) bundle export                            */
/* ------------------------------------------------------------------ */

export interface ColorRunBundleInput {
  runIndex: number;
  colors: string[];
  entries: BatchExportEntry[];
  setupPng: Uint8Array;
  setupText: string;
}

export interface ColorRunsBundleOptions {
  runs: ColorRunBundleInput[];
  manifestCsv: string;
  packingListHtml: string;
}

/**
 * Package multiple AMS print runs into ONE zip archive:
 *   run-<N>/run-<N>-<K>colors.3mf  (combined geometry-only 3MF for that run)
 *   run-<N>/run-<N>-setup.png      (stored, byte-for-byte)
 *   run-<N>/run-<N>-setup.txt      (UTF-8)
 *   manifest.csv                   (UTF-8)
 *   packing-list.html              (UTF-8)
 */
export function exportColorRunsBundle(options: ColorRunsBundleOptions): Uint8Array {
  const { runs, manifestCsv, packingListHtml } = options;
  if (!runs || runs.length === 0) throw new Error('Color runs bundle requires at least one run.');
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    'manifest.csv': strToU8(manifestCsv),
    'packing-list.html': strToU8(packingListHtml),
  };
  for (const r of runs) {
    if (!r.entries || r.entries.length === 0) {
      throw new Error(`Run ${r.runIndex} has no deckbox entries.`);
    }
    const dir = `run-${r.runIndex}`;
    const combined3mf = exportBatchGeometryOnly3MF(
      r.entries,
      `Run ${r.runIndex} (${r.colors.length} colors)`,
    );
    files[`${dir}/run-${r.runIndex}-${r.colors.length}colors.3mf`] = [combined3mf, { level: 0 }];
    files[`${dir}/run-${r.runIndex}-setup.png`] = [r.setupPng, { level: 0 }];
    files[`${dir}/run-${r.runIndex}-setup.txt`] = strToU8(r.setupText);
  }
  return zipSync(files as Parameters<typeof zipSync>[0], { level: 6 });
}
