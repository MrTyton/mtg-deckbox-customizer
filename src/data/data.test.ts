import { describe, expect, it } from 'vitest';
import { FILAMENTS, findFilamentByHex, findNearestFilament, getFilamentById } from './filaments';
import { MANA_SYMBOL_DEFS, MAX_ICON_RADIUS, getManaSymbolPreviewSvgPath } from './mana-symbols';
import { COLOR_IDENTITY_PRESETS } from './presets';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { checkMeshWatertight } from '../engine/index';
import type { DeckboxModelId, ManaCode, SerializedDeckboxModel } from '../engine/mesh-types';
import { MODEL_META, deserializeModel, getModelMeta, resolveModelId } from './models';

type Pt = [number, number];

function segIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

function ringSelfIntersects(ring: Pt[]): boolean {
  const n = ring.length - 1; // closed
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  return false;
}

describe('mana symbols', () => {
  for (const code of Object.keys(MANA_SYMBOL_DEFS) as ManaCode[]) {
    it(`${code} is closed, simple and within radius`, () => {
      const def = MANA_SYMBOL_DEFS[code];
      expect(def.iconPolygons.length).toBeGreaterThan(0);
      let maxR = 0;
      for (const poly of def.iconPolygons)
        for (const ring of poly) {
          expect(ring[0]).toEqual(ring[ring.length - 1]);
          expect(ringSelfIntersects(ring as Pt[])).toBe(false);
          for (const [x, y] of ring) maxR = Math.max(maxR, Math.hypot(x, y));
        }
      console.log(code, 'polys', def.iconPolygons.length, 'rings', def.iconPolygons.reduce((s, p) => s + p.length, 0), 'maxR', maxR.toFixed(3));
      expect(maxR).toBeLessThanOrEqual(MAX_ICON_RADIUS + 1e-6);
      expect(getManaSymbolPreviewSvgPath(code).length).toBeGreaterThan(20);
    });
  }
});

describe('filaments / presets', () => {
  it('has 29 unique filaments', () => {
    expect(FILAMENTS.length).toBe(29);
    expect(new Set(FILAMENTS.map((f) => f.id)).size).toBe(29);
    expect(getFilamentById('pla-silk-cyan')?.hex).toBe('#4E9FE5');
    expect(findFilamentByHex('#ffffff')?.name).toBe('Jade White');
    expect(findNearestFilament('#0A58CB').name).toBe('Blue');
  });
  it('has 27 presets', () => {
    expect(COLOR_IDENTITY_PRESETS.length).toBe(27);
    expect(new Set(COLOR_IDENTITY_PRESETS.map((p) => p.id)).size).toBe(27);
  });
});


describe('model json (all 6 SnapBox models)', () => {
  const root = path.resolve(__dirname, '../..');
  const EXPECTED: Record<DeckboxModelId, [number, number, number]> = {
    'snapbox-one': [13902, 10698, 13698],
    'snapbox-one-toploader': [15082, 11974, 13698],
    'snapbox-one-none': [16372, 11826, 13698],
    'snapbox-pro-token': [12288, 11094, 16008],
    'snapbox-pro-toploader': [11342, 9116, 14894],
    'snapbox-pro-none': [13860, 10176, 14894],
  };
  it('MODEL_META covers the full 2x3 matrix and resolveModelId/getModelMeta round-trip', () => {
    expect(MODEL_META.length).toBe(6);
    for (const series of ['one', 'pro'] as const)
      for (const slot of ['gamegenic', 'toploader', 'none'] as const) {
        const id = resolveModelId(series, slot);
        const m = getModelMeta(id);
        expect([m.series, m.caseSlot]).toEqual([series, slot]);
        expect(m.shortLabel).toBe(`${series === 'one' ? 'One' : 'Pro'} · ${slot[0].toUpperCase()}${slot.slice(1)}`);
      }
  });
  for (const meta of MODEL_META) {
    it(`${meta.id}: triangle counts, lidFace, watertight`, () => {
      const m = deserializeModel(JSON.parse(fs.readFileSync(path.join(root, 'public/models', `${meta.id}.json`), 'utf8')) as SerializedDeckboxModel);
      expect(m.id).toBe(meta.id);
      expect([m.base, m.lid, m.latch].map((x) => x.triangles.length / 3)).toEqual(EXPECTED[meta.id]);
      expect(m.lidFace.normalZ).toBe(-1);
      expect(m.lidFace.z).toBeCloseTo(-12.495, 2);
      for (const part of [m.base, m.lid, m.latch]) {
        const r = checkMeshWatertight(part);
        expect(r.boundaryEdges).toBe(0);
        expect(r.inconsistentWindingEdges).toBe(0);
      }
      expect(checkMeshWatertight(m.lid).watertight).toBe(true);
      expect(checkMeshWatertight(m.base).watertight).toBe(true);
    });
  }
});
