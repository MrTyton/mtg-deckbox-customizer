#!/usr/bin/env node
// Extracts base / lid / latch meshes from the two SnapBox .3mf files into compact JSON.
// Usage: node scripts/extract-models.mjs
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'public', 'models');
const DECIMALS = 4;

const SOURCES = [
  {
    id: 'snapbox-one-toploader',
    file: 'SnapBoxOneToploader.3mf',
    name: 'SnapBox One · Toploader',
    description: 'SnapBox One with a toploader commander case slot.',
    parts: { base: 'object_1', lid: 'object_2', latch: 'object_3' },
    expected: { base: 15082, lid: 11974, latch: 13698 },
  },
  {
    id: 'snapbox-one-none',
    file: 'SnapBoxNone4mm.3mf',
    name: 'SnapBox One · No case',
    description: 'SnapBox One without a commander case slot.',
    parts: { base: 'object_1', lid: 'object_2', latch: 'object_3' },
    expected: { base: 16372, lid: 11826, latch: 13698 },
  },
  {
    id: 'snapbox-pro-toploader',
    file: 'SnapBoxOne_Pro_Toploader.3mf',
    name: 'SnapBox Pro · Toploader',
    description: 'SnapBox Pro with a toploader commander case slot.',
    parts: { base: 'object_1', lid: 'object_2', latch: 'object_3' },
    expected: { base: 11342, lid: 9116, latch: 14894 },
  },
  {
    id: 'snapbox-pro-none',
    file: 'SnapBoxNOne.3mf',
    name: 'SnapBox Pro · No case',
    description: 'SnapBox Pro without a commander case slot.',
    parts: { base: 'object_1', lid: 'object_4', latch: 'object_3' },
    expected: { base: 13860, lid: 10176, latch: 14894 },
  },
  {
    id: 'snapbox-one',
    file: 'SnapBoxOne.3mf',
    name: 'SnapBox One · Gamegenic',
    description: 'SnapBox One – snap-latch deck box for a standard single-row deck, Gamegenic commander case slot.',
    parts: { base: 'object_2', lid: 'object_1', latch: 'object_3' },
    expected: { base: 13902, lid: 10698, latch: 13698 },
  },
  {
    id: 'snapbox-pro-token',
    file: 'SnapBoxPro Token - 10-08-2026 Updated Profile.3mf',
    name: 'SnapBox Pro · Gamegenic',
    description: 'SnapBox Pro Token – deck box with token compartment (updated October profile), Gamegenic commander case slot.',
    parts: { base: 'object_1', lid: 'object_2', latch: 'object_3' },
    expected: { base: 12288, lid: 11094, latch: 16008 },
  },
];

const round = (v) => {
  const f = 10 ** DECIMALS;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

function parseModel(xml) {
  const vertices = [];
  const vre = /<vertex\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"/g;
  let m;
  while ((m = vre.exec(xml))) vertices.push([+m[1], +m[2], +m[3]]);
  const tris = [];
  const tre = /<triangle\s+v1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"/g;
  while ((m = tre.exec(xml))) tris.push([+m[1], +m[2], +m[3]]);
  return { vertices, tris };
}

/** Weld duplicate rounded vertices, drop degenerate triangles, drop unused vertices. */
function buildMesh({ vertices, tris }) {
  const map = new Map();
  const remap = new Array(vertices.length);
  const outV = [];
  vertices.forEach((v, i) => {
    // weld on a finer grid (1e-5) than the output precision so tiny features never collapse into degenerate/non-manifold geometry
    const key = `${v[0].toFixed(5)},${v[1].toFixed(5)},${v[2].toFixed(5)}`;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = outV.length / 3;
      map.set(key, idx);
      outV.push(round(v[0]), round(v[1]), round(v[2]));
    }
    remap[i] = idx;
  });
  const outT = [];
  let degenerate = 0;
  for (const [a, b, c] of tris) {
    const A = remap[a], B = remap[b], C = remap[c];
    if (A === B || B === C || A === C) { degenerate++; continue; }
    outT.push(A, B, C);
  }
  return { vertices: outV, triangles: outT, degenerate };
}

function checkWatertight(mesh) {
  const edges = new Map();
  const t = mesh.triangles;
  for (let i = 0; i < t.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = t[i + k], b = t[i + ((k + 1) % 3)];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const dir = a < b ? 1 : -1;
      const e = edges.get(key) || { n: 0, d: 0 };
      e.n++; e.d += dir;
      edges.set(key, e);
    }
  }
  let boundary = 0, nonManifold = 0, inconsistent = 0;
  for (const e of edges.values()) {
    if (e.n === 1) boundary++;
    else if (e.n !== 2) nonManifold++;
    else if (e.d !== 0) inconsistent++;
  }
  return { boundary, nonManifold, inconsistent, watertight: boundary === 0 && nonManifold === 0 };
}

function bounds(mesh) {
  const v = mesh.vertices;
  const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let i = 0; i < v.length; i += 3)
    for (let k = 0; k < 3; k++) {
      b.min[k] = Math.min(b.min[k], v[i + k]);
      b.max[k] = Math.max(b.max[k], v[i + k]);
    }
  return b;
}

function computeLidFace(lid) {
  const v = lid.vertices, t = lid.triangles;
  const minZ = bounds(lid).min[2];
  const eps = 1e-3;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, count = 0;
  for (let i = 0; i < t.length; i += 3) {
    const ia = t[i] * 3, ib = t[i + 1] * 3, ic = t[i + 2] * 3;
    const za = v[ia + 2], zb = v[ib + 2], zc = v[ic + 2];
    if (Math.abs(za - minZ) > eps || Math.abs(zb - minZ) > eps || Math.abs(zc - minZ) > eps) continue;
    const ux = v[ib] - v[ia], uy = v[ib + 1] - v[ia + 1];
    const wx = v[ic] - v[ia], wy = v[ic + 1] - v[ia + 1];
    const cz = ux * wy - uy * wx;
    const len = Math.abs(cz);
    if (len < 1e-9) continue;
    const nz = cz / len; // flat triangle: normal is purely ±Z
    if (nz >= -0.9) continue;
    count++;
    for (const idx of [ia, ib, ic]) {
      minX = Math.min(minX, v[idx]); maxX = Math.max(maxX, v[idx]);
      minY = Math.min(minY, v[idx + 1]); maxY = Math.max(maxY, v[idx + 1]);
    }
  }
  if (!count) throw new Error('No flat lid face triangles found');
  return { z: round(minZ), minX: round(minX), maxX: round(maxX), minY: round(minY), maxY: round(maxY), normalZ: -1, _tris: count };
}

mkdirSync(OUT_DIR, { recursive: true });

for (const src of SOURCES) {
  const zip = unzipSync(new Uint8Array(readFileSync(join(ROOT, src.file))));
  const out = { id: src.id, name: src.name, description: src.description };
  console.log(`\n== ${src.id} (${src.file})`);
  for (const [part, obj] of Object.entries(src.parts)) {
    const entry = zip[`3D/Objects/${obj}.model`];
    if (!entry) throw new Error(`Missing ${obj}.model in ${src.file}`);
    const raw = parseModel(Buffer.from(entry).toString('utf8'));
    const mesh = buildMesh(raw);
    const nTris = mesh.triangles.length / 3;
    const wt = checkWatertight(mesh);
    const b = bounds(mesh);
    const exp = src.expected[part];
    console.log(
      `  ${part.padEnd(5)} ${obj}: verts=${mesh.vertices.length / 3} tris=${nTris} (raw ${raw.tris.length}, expected ~${exp}, degenerate dropped ${mesh.degenerate})` +
        ` watertight=${wt.watertight} boundaryEdges=${wt.boundary} nonManifold=${wt.nonManifold} inconsistentWinding=${wt.inconsistent}`,
    );
    console.log(`        bbox min=[${b.min.join(', ')}] max=[${b.max.join(', ')}]`);
    if (nTris !== exp) throw new Error(`${src.id} ${part}: expected ${exp} triangles, got ${nTris}`);
    if (wt.boundary || wt.inconsistent || (part === 'lid' && !wt.watertight))
      throw new Error(`${src.id} ${part}: open/inconsistent mesh`);
    // Non-manifold edges in untouched parts (source geometry, e.g. Pro Toploader latch touching itself) are only reported.
    if (!wt.watertight) console.warn(`  WARNING ${src.id} ${part}: ${wt.nonManifold} non-manifold edges inherited from source file (part is not modified by the app)`);
    out[part] = { vertices: mesh.vertices, triangles: mesh.triangles };
    if (part === 'lid') {
      const face = computeLidFace(mesh);
      const tri = face._tris; delete face._tris;
      if (Math.abs(face.z + 12.495) > 0.01) throw new Error(`${src.id}: lid face z ${face.z} is not ~-12.495`);
      out.lidFace = face;
      console.log(`        lidFace (${tri} flat tris): ${JSON.stringify(face)}`);
    }
  }
  const ordered = {
    id: out.id, name: out.name, description: out.description,
    base: out.base, lid: out.lid, latch: out.latch, lidFace: out.lidFace,
  };
  const path = join(OUT_DIR, `${src.id}.json`);
  writeFileSync(path, JSON.stringify(ordered));
  console.log(`  -> ${path} (${(statSync(path).size / 1024 / 1024).toFixed(2)} MB)`);
}
