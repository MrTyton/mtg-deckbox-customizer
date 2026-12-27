import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as opentype from 'opentype.js';
import {
  imprintDeckbox,
  buildPrintPlateTransforms,
  buildAssembledTransforms,
  checkMeshWatertight,
  layoutLidArtwork,
} from '../index';
import type { DeckboxConfig, DeckboxModelData, DeckboxModelId, IndexedMesh, SerializedDeckboxModel } from '../index';
import { deserializeModel } from '../../data/models';
import { createManaSymbolSpec } from '../../data/mana-symbols';

const root = path.resolve(__dirname, '../../..');
const fb = fs.readFileSync(path.join(root, 'public/fonts/Cinzel-Bold.ttf'));
const font = opentype.parse(fb.buffer.slice(fb.byteOffset, fb.byteOffset + fb.byteLength));

const ALL: DeckboxModelId[] = [
  'snapbox-one',
  'snapbox-one-toploader',
  'snapbox-one-none',
  'snapbox-pro-token',
  'snapbox-pro-toploader',
  'snapbox-pro-none',
];

function load(id: DeckboxModelId): DeckboxModelData {
  return deserializeModel(
    JSON.parse(fs.readFileSync(path.join(root, 'public/models', `${id}.json`), 'utf8')) as SerializedDeckboxModel,
  );
}

function bbox(mesh: IndexedMesh, tx = 0, ty = 0, tz = 0) {
  const v = mesh.vertices;
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < v.length; i += 3) {
    b.minX = Math.min(b.minX, v[i] + tx); b.maxX = Math.max(b.maxX, v[i] + tx);
    b.minY = Math.min(b.minY, v[i + 1] + ty); b.maxY = Math.max(b.maxY, v[i + 1] + ty);
    b.minZ = Math.min(b.minZ, v[i + 2] + tz); b.maxZ = Math.max(b.maxZ, v[i + 2] + tz);
  }
  return b;
}

/** Area of triangles lying on z = 0 (after tz) whose outward normal is -Z. */
function bedContactArea(mesh: IndexedMesh, tz: number) {
  const v = mesh.vertices;
  const t = mesh.triangles;
  let area = 0;
  for (let i = 0; i < t.length / 3; i++) {
    const [a, b, c] = [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]];
    if (![a, b, c].every((k) => Math.abs(v[k * 3 + 2] + tz) < 0.01)) continue;
    const cross = (v[b * 3] - v[a * 3]) * (v[c * 3 + 1] - v[a * 3 + 1]) - (v[b * 3 + 1] - v[a * 3 + 1]) * (v[c * 3] - v[a * 3]);
    if (cross < 0) area += -cross / 2; // normal -Z (flat triangle in z)
  }
  return area;
}

describe.each(ALL)('all-model matrix: %s', (id) => {
  const model = load(id);
  const config: DeckboxConfig = {
    modelId: id,
    caseColor: '#000000',
    lidColor: '#000000',
    claspColor: '#EC008C',
    text: 'Urza, Chief Artificer',
    textColor: '#EC008C',
    fontId: 'cinzel-bold',
    fontSizeMm: 12,
    autoFitText: true,
    symbols: (['W', 'U', 'B'] as const).map(createManaSymbolSpec),
    symbolLayout: 'inverted-triangle',
    symbolDiameterMm: 16,
    symbolGapMm: 1.5,
    symbolSide: 'left',
    singleLineText: false,
    flipLid180: false,
  };
  const result = imprintDeckbox(model, config, font);

  it('lid imprint is a single watertight manifold with no scaling warnings', () => {
    expect(checkMeshWatertight(result.lid)).toMatchObject({
      watertight: true,
      boundaryEdges: 0,
      nonManifoldEdges: 0,
      inconsistentWindingEdges: 0,
      components: 1,
    });
    expect(result.stats.warnings.filter((w) => /scaled|could not|touches/i.test(w))).toEqual([]);
  });

  it('print plate: every part rests on z=0 on a real flat face, correct heights, no overlaps, fits bed', () => {
    const items = buildPrintPlateTransforms(result);
    const [base, lid, latch] = items;
    const bb = items.map((it) => bbox(it.mesh, it.tx, it.ty, it.tz));
    bb.forEach((b, i) => {
      expect(b.minZ).toBeCloseTo(0, 3);
      expect(b.minX).toBeGreaterThanOrEqual(0);
      expect(b.maxX).toBeLessThanOrEqual(256);
      expect(b.minY).toBeGreaterThanOrEqual(0);
      expect(b.maxY).toBeLessThanOrEqual(256);
      // rotation must not change topology; (the shared Pro toploader/none latch has 4 non-manifold edges in the source STL)
      const src = [model.base, result.lid, model.latch][i];
      const rep = checkMeshWatertight(items[i].mesh);
      expect(rep).toMatchObject({ boundaryEdges: 0, inconsistentWindingEdges: 0 });
      expect(rep.nonManifoldEdges).toBe(checkMeshWatertight(src).nonManifoldEdges);
      if (i < 2) expect(rep.watertight).toBe(true);
    });
    console.log(id, 'plate heights (base/lid/latch):', bb.map((b) => (b.maxZ - b.minZ).toFixed(2)).join(' / '),
      'bed contact:', items.map((it) => bedContactArea(it.mesh, it.tz).toFixed(0)).join(' / '));
    expect(bb[0].maxZ - bb[0].minZ).toBeGreaterThan(75);
    expect(bb[0].maxZ - bb[0].minZ).toBeLessThan(90);
    expect(bb[1].maxZ - bb[1].minZ).toBeCloseTo(25, 0);
    const latchH = id.startsWith('snapbox-pro') ? 9.8 : 15.8;
    expect(bb[2].maxZ - bb[2].minZ).toBeCloseTo(latchH, 0);
    expect(bedContactArea(base.mesh, base.tz)).toBeGreaterThan(1000);
    expect(bedContactArea(lid.mesh, lid.tz)).toBeGreaterThan(1000);
    expect(bedContactArea(latch.mesh, latch.tz)).toBeGreaterThan(id.startsWith('snapbox-pro') ? 240 : 100);
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++) {
        const a = bb[i];
        const b = bb[j];
        expect(a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY).toBe(false);
      }
  });

  it('flipLid180: watertight lid and rotates text + symbol centroids 180 deg around face center', () => {
    const flippedCfg: DeckboxConfig = { ...config, flipLid180: true };
    const layNormal = layoutLidArtwork(config, font, model.lidFace);
    const layFlipped = layoutLidArtwork(flippedCfg, font, model.lidFace);
    const cu = (layNormal.safeRect.uMin + layNormal.safeRect.uMax) / 2;
    const cv = (layNormal.safeRect.vMin + layNormal.safeRect.vMax) / 2;

    const tb0 = layNormal.textBounds!;
    const tb1 = layFlipped.textBounds!;
    expect((tb0.uMin + tb0.uMax) / 2 + (tb1.uMin + tb1.uMax) / 2).toBeCloseTo(2 * cu, 4);
    expect((tb0.vMin + tb0.vMax) / 2 + (tb1.vMin + tb1.vMax) / 2).toBeCloseTo(2 * cv, 4);

    expect(layFlipped.symbols.length).toBe(layNormal.symbols.length);
    for (let i = 0; i < layNormal.symbols.length; i++) {
      expect(layNormal.symbols[i].cx + layFlipped.symbols[i].cx).toBeCloseTo(2 * cu, 4);
      expect(layNormal.symbols[i].cy + layFlipped.symbols[i].cy).toBeCloseTo(2 * cv, 4);
    }

    const resFlipped = imprintDeckbox(model, flippedCfg, font);
    expect(checkMeshWatertight(resFlipped.lid)).toMatchObject({
      watertight: true,
      boundaryEdges: 0,
      nonManifoldEdges: 0,
      inconsistentWindingEdges: 0,
      components: 1,
    });
    expect(resFlipped.stats.warnings.filter((w) => /scaled|could not|touches/i.test(w))).toEqual([]);
  });

  it('assembled view: Base at z=0 centered, Lid on top, Latch on -X clasp side, winding preserved', () => {
    const items = buildAssembledTransforms(result);
    expect(items.map((it) => it.name)).toEqual(['Base', 'Lid', 'Latch']);
    const [base, lid, latch] = items;
    const bb = items.map((it) => bbox(it.mesh, it.tx, it.ty, it.tz));
    console.log(
      id,
      'assembled:',
      items
        .map(
          (it, i) =>
            `${it.name}[x:${bb[i].minX.toFixed(1)}..${bb[i].maxX.toFixed(1)},y:${bb[i].minY.toFixed(1)}..${bb[i].maxY.toFixed(1)},z:${bb[i].minZ.toFixed(1)}..${bb[i].maxZ.toFixed(1)}]`,
        )
        .join(' '),
    );
    // Base rests at z=0, centered at X=0, Y=0
    expect(bb[0].minZ).toBeCloseTo(0, 3);
    expect((bb[0].minX + bb[0].maxX) / 2).toBeCloseTo(0, 2);
    expect((bb[0].minY + bb[0].maxY) / 2).toBeCloseTo(0, 2);
    // Lid sits on top of Base rim (overlapping slightly at hinge/lip, outer face above Base)
    expect(bb[1].maxZ).toBeGreaterThan(bb[0].maxZ);
    expect(bb[1].minZ).toBeLessThan(bb[0].maxZ);
    expect((bb[1].minX + bb[1].maxX) / 2).toBeCloseTo(0, 2);
    // Latch sits on -X clasp side
    const latchCenterX = (bb[2].minX + bb[2].maxX) / 2;
    expect(latchCenterX).toBeLessThan(-75);
    expect(bb[2].minZ).toBeGreaterThan(30);
    expect(bb[2].maxZ).toBeLessThan(bb[1].maxZ + 5);
    // Topology / winding preserved
    items.forEach((it, i) => {
      const src = [model.base, result.lid, model.latch][i];
      const rep = checkMeshWatertight(it.mesh);
      expect(rep).toMatchObject({ boundaryEdges: 0, inconsistentWindingEdges: 0 });
      expect(rep.nonManifoldEdges).toBe(checkMeshWatertight(src).nonManifoldEdges);
      if (i < 2) expect(rep.watertight).toBe(true);
    });
  });
});
