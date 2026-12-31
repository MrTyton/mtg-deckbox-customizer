import { describe, it, expect, beforeAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as opentype from 'opentype.js';
import { unzipSync, strFromU8 } from 'fflate';
import {
  imprintDeckbox,
  exportGeometryOnly3MF,
  buildPrintPlateTransforms,
  checkMeshWatertight,
  layoutLidArtwork,
  getContrastBorderColor,
  viewerToWorld,
} from '../index';
import type { DeckboxConfig, DeckboxModelData, ManaCode, SerializedDeckboxModel } from '../index';
import { deserializeModel } from '../../data/models';
import { createManaSymbolSpec } from '../../data/mana-symbols';

const root = path.resolve(__dirname, '../../..');

function loadModel(file: string): DeckboxModelData {
  const json = JSON.parse(fs.readFileSync(path.join(root, 'public/models', file), 'utf8')) as SerializedDeckboxModel;
  return deserializeModel(json);
}
function loadFontFile(file: string): opentype.Font {
  const buf = fs.readFileSync(path.join(root, 'public/fonts', file));
  return opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

const BLACK = '#000000';
const MAGENTA = '#EC008C';
const BLUE_GREY = '#5B6579';
const MINT = '#5BC08A';
const PURPLE = '#52307C';
const BEIGE = '#F7E6C4';

function cfg(
  modelId: DeckboxConfig['modelId'],
  text: string,
  caseColor: string,
  accent: string,
  codes: ManaCode[],
  extra: Partial<DeckboxConfig> = {},
): DeckboxConfig {
  return {
    modelId,
    caseColor,
    lidColor: caseColor,
    claspColor: accent,
    text,
    textColor: accent,
    fontId: 'cinzel-bold',
    fontSizeMm: 12,
    autoFitText: true,
    symbols: codes.map(createManaSymbolSpec),
    symbolLayout: 'inverted-triangle',
    symbolDiameterMm: 14,
    symbolGapMm: 2,
    symbolSide: 'left',
    singleLineText: false,
    flipLid180: false,
    ...extra,
  };
}

const CASES: { name: string; build: (id: DeckboxConfig['modelId']) => DeckboxConfig }[] = [
  { name: 'Esper', build: (id) => cfg(id, 'Urza, Chief Artificer', BLACK, MAGENTA, ['W', 'U', 'B']) },
  { name: 'Jund', build: (id) => cfg(id, 'Hearthhull', BLUE_GREY, MINT, ['B', 'R', 'G']) },
  { name: 'Temur', build: (id) => cfg(id, 'Magus Lucea Kane', PURPLE, BEIGE, ['G', 'U', 'R']) },
];

const MODELS = ['snapbox-one.json', 'snapbox-pro-token.json'];

const font: opentype.Font = loadFontFile('Cinzel-Bold.ttf');

function triNz(mesh: { vertices: Float32Array; triangles: Uint32Array }, i: number) {
  const v = mesh.vertices;
  const t = mesh.triangles;
  const a = t[i * 3];
  const b = t[i * 3 + 1];
  const c = t[i * 3 + 2];
  const ux = v[b * 3] - v[a * 3];
  const uy = v[b * 3 + 1] - v[a * 3 + 1];
  const uz = v[b * 3 + 2] - v[a * 3 + 2];
  const wx = v[c * 3] - v[a * 3];
  const wy = v[c * 3 + 1] - v[a * 3 + 1];
  const wz = v[c * 3 + 2] - v[a * 3 + 2];
  const nx = uy * wz - uz * wy;
  const ny = uz * wx - ux * wz;
  const nz = ux * wy - uy * wx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return nz / len;
}

describe('input models', () => {
  for (const file of MODELS) {
    it(`${file} lid is watertight with single component`, () => {
      const m = loadModel(file);
      const r = checkMeshWatertight(m.lid);
      expect(r.watertight).toBe(true);
      expect(r.components).toBe(1);
    });
  }
});

for (const file of MODELS) {
  describe(`imprint ${file}`, () => {
    const model = loadModel(file);
    for (const c of CASES) {
      describe(c.name, () => {
        const config = c.build(model.id);
        const result = imprintDeckbox(model, config, font);

        it('lid is a single watertight 2-manifold', () => {
          const rep = checkMeshWatertight(result.lid);
          expect(rep.boundaryEdges).toBe(0);
          expect(rep.nonManifoldEdges).toBe(0);
          expect(rep.inconsistentWindingEdges).toBe(0);
          expect(rep.components).toBe(1);
          expect(rep.watertight).toBe(true);
        });

        it('has no warnings', () => {
          expect(result.stats.warnings).toEqual([]);
        });

        it('all imprinted flat-face triangles face outward (-Z)', () => {
          const z0 = model.lidFace.z;
          const v = result.lid.vertices;
          const t = result.lid.triangles;
          let flat = 0;
          for (let i = 0; i < t.length / 3; i++) {
            const zs = [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]].map((k) => v[k * 3 + 2]);
            if (zs.every((z) => Math.abs(z - z0) < 0.06)) {
              flat++;
              expect(triNz(result.lid, i)).toBeLessThan(-0.99);
            }
          }
          expect(flat).toBeGreaterThan(100);
        });

        it('colors: palette contains case, clasp, text and symbol colors; base/latch uniform', () => {
          expect(result.palette).toContain(config.caseColor.toUpperCase());
          expect(result.palette).toContain(config.claspColor.toUpperCase());
          for (const s of config.symbols) {
            expect(result.palette).toContain(s.badgeColor.toUpperCase());
          }
          expect(new Set(result.base.triangleColors).size).toBe(1);
          expect(new Set(result.latch.triangleColors).size).toBe(1);
          expect(result.palette[result.base.triangleColors![0]]).toBe(config.caseColor.toUpperCase());
          expect(result.palette[result.latch.triangleColors![0]]).toBe(config.claspColor.toUpperCase());
          for (const h of result.palette) expect(h).toMatch(/^#[0-9A-F]{6}$/);
          expect(new Set(result.palette).size).toBe(result.palette.length);
        });

        it('base and latch triangle counts are preserved', () => {
          expect(result.base.triangles.length).toBe(model.base.triangles.length);
          expect(result.latch.triangles.length).toBe(model.latch.triangles.length);
        });

        it('exports a geometry-only 3MF', () => {
          const bytes = exportGeometryOnly3MF(result, `${c.name} test`);
          const files = unzipSync(bytes);
          expect(Object.keys(files).sort()).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
          const xml = strFromU8(files['3D/3dmodel.model']);
          expect(xml).toContain('<m:colorgroup');
          expect(xml).toContain('xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"');
          expect((xml.match(/<object /g) ?? []).length).toBe(3);
          expect((xml.match(/<item /g) ?? []).length).toBe(3);
          expect((xml.match(/<m:color /g) ?? []).length).toBe(result.palette.length);
          for (const h of result.palette) expect(xml).toContain(`<m:color color="${h}FF"/>`);
          const used = new Set<number>();
          for (const m of xml.matchAll(/p1="(\d+)"/g)) used.add(Number(m[1]));
          for (let i = 0; i < result.palette.length; i++) expect(used.has(i)).toBe(true);
          const nTri = (xml.match(/<triangle /g) ?? []).length;
          expect(nTri).toBe(
            result.base.triangles.length / 3 + result.lid.triangles.length / 3 + result.latch.triangles.length / 3,
          );
          expect(xml).not.toMatch(/project_settings|slic3r|bambu/i);
        });

        it('print plate: parts flat at z=0, no overlap, 10mm gap', () => {
          const items = buildPrintPlateTransforms(result);
          expect(items.map((i) => i.name)).toEqual(['Base', 'Lid', 'Latch']);
          const ranges = items.map((it) => {
            let minY = Infinity;
            let maxY = -Infinity;
            let minZ = Infinity;
            const v = it.mesh.vertices;
            for (let i = 0; i < v.length; i += 3) {
              minY = Math.min(minY, v[i + 1] + it.ty);
              maxY = Math.max(maxY, v[i + 1] + it.ty);
              minZ = Math.min(minZ, v[i + 2] + it.tz);
            }
            expect(minZ).toBeCloseTo(0, 3);
            return [minY, maxY];
          });
          for (let i = 1; i < ranges.length; i++) expect(ranges[i][0] - ranges[i - 1][1]).toBeGreaterThanOrEqual(9.99);
        });
      });
    }
  });
}

describe('orientation', () => {
  const model = loadModel('snapbox-one.json');
  const Lcfg = cfg(model.id, 'L', BLACK, MAGENTA, [], { autoFitText: true });

  it('default (flipLid180=false) faces the -Y card window upright and L-to-R; flipLid180=true flips 180 deg', () => {
    const layoutDefault = layoutLidArtwork(Lcfg, font, model.lidFace);
    const layoutFlipped = layoutLidArtwork({ ...Lcfg, flipLid180: true }, font, model.lidFace);
    const meanU = (lay: ReturnType<typeof layoutLidArtwork>, pred: (v: number) => boolean) => {
      let s = 0;
      let n = 0;
      for (const poly of lay.text) for (const p of poly[0]) if (pred(p[1])) { s += p[0]; n++; }
      return s / n;
    };
    // Default (flipLid180=false): rotated 180 deg in viewer (u,v) so foot of 'L' is at high v extending toward -u (+worldX)
    const b0 = layoutDefault.textBounds!;
    const h0 = b0.vMax - b0.vMin;
    expect(meanU(layoutDefault, (v) => v > b0.vMax - 0.2 * h0)).toBeLessThan(
      meanU(layoutDefault, (v) => v < b0.vMin + 0.2 * h0) - 1,
    );
    // Flipped (flipLid180=true): unrotated in viewer (u,v) so foot of 'L' is at low v extending toward +u (-worldX)
    const b1 = layoutFlipped.textBounds!;
    const h1 = b1.vMax - b1.vMin;
    expect(meanU(layoutFlipped, (v) => v < b1.vMin + 0.2 * h1)).toBeGreaterThan(
      meanU(layoutFlipped, (v) => v > b1.vMax - 0.2 * h1) + 1,
    );
  });

  it('on the lid mesh default (flipLid180=false) has L foot at +worldY extending toward +worldX (upright from -Y card window)', () => {
    const result = imprintDeckbox(model, Lcfg, font);
    const magentaIdx = result.palette.indexOf(MAGENTA);
    const v = result.lid.vertices;
    const t = result.lid.triangles;
    const cols = result.lid.triangleColors!;
    let minY = Infinity;
    let maxY = -Infinity;
    const cs: [number, number][] = [];
    for (let i = 0; i < cols.length; i++) {
      if (cols[i] !== magentaIdx) continue;
      const a = t[i * 3], b = t[i * 3 + 1], c = t[i * 3 + 2];
      const x = (v[a * 3] + v[b * 3] + v[c * 3]) / 3;
      const y = (v[a * 3 + 1] + v[b * 3 + 1] + v[c * 3 + 1]) / 3;
      cs.push([x, y]);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    expect(cs.length).toBeGreaterThan(10);
    const h = maxY - minY;
    const m = (pred: (y: number) => boolean) => {
      const sel = cs.filter((p) => pred(p[1]));
      return sel.reduce((s, p) => s + p[0], 0) / sel.length;
    };
    // Default (facing -Y card window): high raw worldY (= bottom when lid flipped 180° about X) extends toward +worldX (right)
    expect(m((y) => y > maxY - 0.2 * h)).toBeGreaterThan(m((y) => y < minY + 0.2 * h) + 1);
  });

  it('viewerToWorld maps (u,v) to (-u, v)', () => {
    expect(viewerToWorld(3, 4)).toEqual([-3, 4]);
  });

  it('symbols are placed at chosen side with >=2mm inset; inverted triangle = 2 on top, 1 below (card-window facing default)', () => {
    const c = cfg(model.id, 'Urza', BLACK, MAGENTA, ['W', 'U', 'B']);
    const L = layoutLidArtwork(c, font, model.lidFace);
    // On raw -Z face with default card-window orientation: -v (+assembledY) is top, +v (-assembledY) is bottom
    expect(L.symbols[0].cy).toBeCloseTo(L.symbols[1].cy, 6);
    expect(L.symbols[2].cy).toBeGreaterThan(L.symbols[0].cy);
    expect(L.symbols[2].cx).toBeCloseTo((L.symbols[0].cx + L.symbols[1].cx) / 2, 6);
    // symbolSide='left' puts symbols at smaller worldX (-cx) on flipLid180=false and larger worldX on flipLid180=true
    const LFlipped = layoutLidArtwork({ ...c, flipLid180: true }, font, model.lidFace);
    expect(viewerToWorld(L.symbols[0].cx, L.symbols[0].cy)[0]).toBeLessThan(
      viewerToWorld(LFlipped.symbols[0].cx, LFlipped.symbols[0].cy)[0],
    );
    const R = layoutLidArtwork({ ...c, symbolSide: 'right' }, font, model.lidFace);
    expect(viewerToWorld(R.symbols[0].cx, R.symbols[0].cy)[0]).toBeGreaterThan(
      viewerToWorld(L.symbols[0].cx, L.symbols[0].cy)[0],
    );
    for (const lay of [L, R]) {
      const sr = lay.safeRect;
      expect(sr.uMin).toBeCloseTo(-model.lidFace.maxX + 2, 6);
      expect(lay.symbolBounds!.uMin).toBeGreaterThanOrEqual(sr.uMin - 1e-6);
      expect(lay.symbolBounds!.uMax).toBeLessThanOrEqual(sr.uMax + 1e-6);
      expect(lay.textBounds!.uMin).toBeGreaterThanOrEqual(sr.uMin - 1e-6);
      expect(lay.textBounds!.uMax).toBeLessThanOrEqual(sr.uMax + 1e-6);
      expect(lay.textBounds!.vMin).toBeGreaterThanOrEqual(sr.vMin - 1e-6);
      expect(lay.textBounds!.vMax).toBeLessThanOrEqual(sr.vMax + 1e-6);
    }
    // text does not overlap symbols (3mm gap)
    expect(L.symbolBounds!.uMin).toBeGreaterThanOrEqual(L.textBounds!.uMax + 2.99);
  });
});

describe('robustness', () => {
  const model = loadModel('snapbox-pro-token.json');
  const layouts = ['row', 'column', 'triangle', 'inverted-triangle'] as const;
  for (const layoutName of layouts) {
    it(`stays watertight with ${layoutName} layout of 5 symbols, right side, other fonts`, () => {
      const f = loadFontFile('Oswald-Bold.ttf');
      const c = cfg(model.id, 'Sauron, the Dark Lord', BLACK, MAGENTA, ['W', 'U', 'B', 'R', 'G'], {
        symbolLayout: layoutName,
        symbolSide: 'right',
        symbolDiameterMm: 12,
      });
      const r = imprintDeckbox(model, c, f);
      expect(checkMeshWatertight(r.lid).watertight).toBe(true);
      expect(checkMeshWatertight(r.lid).components).toBe(1);
    });
  }

  it('handles empty text, no symbols, and same text/lid colors', () => {
    const c1 = cfg(model.id, '', BLACK, MAGENTA, []);
    expect(checkMeshWatertight(imprintDeckbox(model, c1, font).lid).watertight).toBe(true);
    const c2 = cfg(model.id, 'Same', BLACK, BLACK, ['C']);
    const r2 = imprintDeckbox(model, c2, font);
    expect(checkMeshWatertight(r2.lid).watertight).toBe(true);
  });

  it('manual font size (no auto-fit) works', () => {
    const c = cfg(model.id, 'Hearthhull', BLUE_GREY, MINT, ['B', 'R', 'G'], { autoFitText: false, fontSizeMm: 10 });
    const r = imprintDeckbox(model, c, font);
    expect(checkMeshWatertight(r.lid).watertight).toBe(true);
  });
});

describe('print plate orientation', () => {
  function bbox(mesh: { vertices: Float32Array }, tx = 0, ty = 0, tz = 0) {
    const v = mesh.vertices;
    const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (let i = 0; i < v.length; i += 3) {
      b.minX = Math.min(b.minX, v[i] + tx); b.maxX = Math.max(b.maxX, v[i] + tx);
      b.minY = Math.min(b.minY, v[i + 1] + ty); b.maxY = Math.max(b.maxY, v[i + 1] + ty);
      b.minZ = Math.min(b.minZ, v[i + 2] + tz); b.maxZ = Math.max(b.maxZ, v[i + 2] + tz);
    }
    return b;
  }
  /** Sum of area of triangles lying at z=0 with outward normal -Z. */
  function bedContactArea(mesh: { vertices: Float32Array; triangles: Uint32Array }, tz: number) {
    const v = mesh.vertices;
    const t = mesh.triangles;
    let area = 0;
    for (let i = 0; i < t.length / 3; i++) {
      const ks = [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]];
      if (!ks.every((k) => Math.abs(v[k * 3 + 2] + tz) < 0.01)) continue;
      if (triNz(mesh, i) < -0.99) {
        const [a, b, c] = ks;
        area += Math.abs((v[b * 3] - v[a * 3]) * (v[c * 3 + 1] - v[a * 3 + 1]) - (v[b * 3 + 1] - v[a * 3 + 1]) * (v[c * 3] - v[a * 3])) / 2;
      }
    }
    return area;
  }

  for (const file of MODELS) {
    it(`${file}: parts rest flat on z=0, stay watertight, do not overlap, fit the 256mm bed`, () => {
      const model = loadModel(file);
      const result = imprintDeckbox(model, CASES[0].build(model.id), font);
      const items = buildPrintPlateTransforms(result);
      const boxes = items.map((it) => bbox(it.mesh, it.tx, it.ty, it.tz));
      items.forEach((it, i) => {
        const b = boxes[i];
        console.log(file, it.name, 'raw', JSON.stringify(bbox(
          it.name === 'Base' ? model.base : it.name === 'Lid' ? result.lid : model.latch)),
          'plate', JSON.stringify(b));
        expect(b.minZ).toBeCloseTo(0, 3);
        expect(b.minX).toBeGreaterThanOrEqual(0);
        expect(b.maxX).toBeLessThanOrEqual(256);
        expect(b.minY).toBeGreaterThanOrEqual(0);
        expect(b.maxY).toBeLessThanOrEqual(256);
        expect(checkMeshWatertight(it.mesh).watertight).toBe(true);
        expect(checkMeshWatertight(it.mesh).components).toBe(1);
        // sits on a real flat face
        expect(bedContactArea(it.mesh, it.tz)).toBeGreaterThan(it.name === 'Latch' ? 100 : 500);
      });
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
          expect(overlap).toBe(false);
        }
    });
  }

  it('snapbox-pro-token: base lies down (Z ~ old Y extent, large flat bottom) and latch lies flat (~9.8mm tall)', () => {
    const model = loadModel('snapbox-pro-token.json');
    const result = imprintDeckbox(model, CASES[1].build(model.id), font);
    const [base, lid, latch] = buildPrintPlateTransforms(result);
    const rawBase = bbox(model.base);
    const bb = bbox(base.mesh);
    expect(bb.maxZ - bb.minZ).toBeCloseTo(rawBase.maxY - rawBase.minY, 2);
    expect(bb.maxZ - bb.minZ).toBeGreaterThan(80);
    expect(bb.maxX - bb.minX).toBeCloseTo(168.88, 0);
    expect(bb.maxY - bb.minY).toBeCloseTo(54, 0);
    expect(bedContactArea(base.mesh, base.tz)).toBeGreaterThan(1000);
    const lb = bbox(latch.mesh);
    expect(lb.maxZ - lb.minZ).toBeCloseTo(9.8, 1);
    expect(lb.maxX - lb.minX).toBeCloseTo(38.73, 1);
    expect(lb.maxY - lb.minY).toBeCloseTo(19.8, 1);
    expect(bedContactArea(latch.mesh, latch.tz)).toBeGreaterThan(200);
    // lid unrotated
    expect(lid.mesh.vertices).toBe(result.lid.vertices);
  });

  it('snapbox-one: parts are not rotated', () => {
    const model = loadModel('snapbox-one.json');
    const result = imprintDeckbox(model, CASES[0].build(model.id), font);
    const items = buildPrintPlateTransforms(result);
    expect(items[0].mesh.vertices).toBe(result.base.vertices);
    expect(items[2].mesh.vertices).toBe(result.latch.vertices);
  });
});

describe('compact triangle packing & single-line text', () => {
  for (const file of MODELS) {
    it(`${file}: 16mm/1.5mm inverted triangle of 3 fits without scaling warning`, () => {
      const model = loadModel(file);
      const c = cfg(model.id, 'Urza, Chief Artificer', BLACK, MAGENTA, ['W', 'U', 'B'], {
        symbolDiameterMm: 16,
        symbolGapMm: 1.5,
      });
      const result = imprintDeckbox(model, c, font);
      expect(result.stats.warnings.filter((w) => /scaled/i.test(w))).toEqual([]);
      const lay = layoutLidArtwork(c, font, model.lidFace);
      const tri = lay.symbolBounds!;
      // equilateral row step: height = d + (d+gap)*sqrt(3)/2
      expect(tri.vMax - tri.vMin).toBeCloseTo(16 + (17.5 * Math.sqrt(3)) / 2, 6);
      expect(Math.abs(lay.symbols[0].cy - lay.symbols[2].cy)).toBeCloseTo((17.5 * Math.sqrt(3)) / 2, 6);
      const rep = checkMeshWatertight(result.lid);
      expect(rep).toMatchObject({ watertight: true, boundaryEdges: 0, nonManifoldEdges: 0, inconsistentWindingEdges: 0, components: 1 });
    });

    it(`${file}: singleLineText keeps the whole name on one horizontal band`, () => {
      const model = loadModel(file);
      const base = cfg(model.id, 'Urza, Chief Artificer', BLACK, MAGENTA, ['W', 'U', 'B'], {
        symbolDiameterMm: 16,
        symbolGapMm: 1.5,
      });
      const multi = layoutLidArtwork(base, font, model.lidFace);
      const single = layoutLidArtwork({ ...base, singleLineText: true }, font, model.lidFace);
      const mb = multi.textBounds!;
      const sb = single.textBounds!;
      // default wraps to two lines (tall block); single line is a shallow band
      expect(mb.vMax - mb.vMin).toBeGreaterThan(sb.vMax - sb.vMin);
      expect(sb.vMax - sb.vMin).toBeLessThan(0.7 * (single.safeRect.vMax - single.safeRect.vMin));
      // no glyph polygon sits on a second line: all polygons overlap the band around the baseline row
      // (glyphs/dots may extend above/below, but centers lie within the text height)
      const h = sb.vMax - sb.vMin;
      for (const poly of single.text) {
        const ys = poly[0].map((p) => p[1]);
        const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
        expect(mid).toBeGreaterThanOrEqual(sb.vMin - 1e-6);
        expect(mid).toBeLessThanOrEqual(sb.vMax + 1e-6);
        expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(h + 1e-6);
      }
      // fits remaining width beside symbols (default card-window orientation puts left symbols at high u, text at low u)
      expect(single.symbolBounds!.uMin).toBeGreaterThanOrEqual(sb.uMax + 2.99);
      expect(sb.uMin).toBeGreaterThanOrEqual(single.safeRect.uMin - 1e-6);
      const result = imprintDeckbox(model, { ...base, singleLineText: true }, font);
      const rep = checkMeshWatertight(result.lid);
      expect(rep).toMatchObject({ watertight: true, boundaryEdges: 0, nonManifoldEdges: 0, inconsistentWindingEdges: 0, components: 1 });
    });
  }
});

describe('auto contrast border when badgeColor matches lidColor', () => {
  const BLUE = '#0A58CA';
  const model = loadModel('snapbox-one.json');

  function countFlatFaceColorTris(
    res: ReturnType<typeof imprintDeckbox>,
    hex: string,
    z0: number,
  ): number {
    const idx = res.palette.indexOf(hex.toUpperCase());
    if (idx < 0) return 0;
    const v = res.lid.vertices;
    const t = res.lid.triangles;
    const cols = res.lid.triangleColors!;
    let count = 0;
    for (let i = 0; i < cols.length; i++) {
      if (cols[i] !== idx) continue;
      const a = t[i * 3];
      const b = t[i * 3 + 1];
      const c = t[i * 3 + 2];
      if (
        Math.abs(v[a * 3 + 2] - z0) < 0.06 &&
        Math.abs(v[b * 3 + 2] - z0) < 0.06 &&
        Math.abs(v[c * 3 + 2] - z0) < 0.06
      ) {
        count++;
      }
    }
    return count;
  }

  it('getContrastBorderColor returns #FFFFFF for dark match, #000000 for light match, null when different', () => {
    expect(getContrastBorderColor('#0a58ca', '#0A58CA')).toBe('#FFFFFF');
    expect(getContrastBorderColor('#000000', '#000000')).toBe('#FFFFFF');
    expect(getContrastBorderColor('#f7e6c4', '#F7E6C4')).toBe('#000000');
    expect(getContrastBorderColor('#ffffff', '#FFFFFF')).toBe('#000000');
    expect(getContrastBorderColor('#000000', '#0A58CA')).toBeNull();
  });

  it('Blue lid (#0A58CA) + Blue U badge adds #FFFFFF border ring triangles and stays watertight', () => {
    const c = cfg(model.id, 'Urza, Chief Artificer', BLUE, MAGENTA, ['W', 'U', 'B'], {
      symbolDiameterMm: 16,
      symbolGapMm: 1.5,
      // Give U a non-white icon so any #FFFFFF flat-face triangles come strictly from the border ring
      symbols: [
        createManaSymbolSpec('W'),
        { code: 'U', badgeColor: BLUE, iconColor: MAGENTA },
        createManaSymbolSpec('B'),
      ],
    });
    const lay = layoutLidArtwork(c, font, model.lidFace);
    expect(lay.symbols[0].border).toBeUndefined();
    expect(lay.symbols[1].borderColor).toBe('#FFFFFF');
    expect(lay.symbols[1].border).toBeDefined();
    expect(lay.symbols[2].border).toBeUndefined();

    const res = imprintDeckbox(model, c, font);
    expect(res.palette).toContain('#FFFFFF');
    expect(countFlatFaceColorTris(res, '#FFFFFF', model.lidFace.z)).toBeGreaterThan(50);
    expect(checkMeshWatertight(res.lid)).toMatchObject({
      watertight: true,
      boundaryEdges: 0,
      nonManifoldEdges: 0,
      inconsistentWindingEdges: 0,
      components: 1,
    });
  });

  it('Beige lid (#F7E6C4) + Beige W badge adds #000000 border ring triangles and stays watertight', () => {
    const c = cfg(model.id, 'Urza, Chief Artificer', BEIGE, MAGENTA, ['W', 'U', 'B'], {
      symbolDiameterMm: 16,
      symbolGapMm: 1.5,
      // Give W a non-black icon so any #000000 flat-face triangles come strictly from the border ring
      symbols: [
        { code: 'W', badgeColor: BEIGE, iconColor: MAGENTA },
        createManaSymbolSpec('U'),
      ],
    });
    const lay = layoutLidArtwork(c, font, model.lidFace);
    expect(lay.symbols[0].borderColor).toBe('#000000');
    expect(lay.symbols[0].border).toBeDefined();
    expect(lay.symbols[1].border).toBeUndefined();

    const res = imprintDeckbox(model, c, font);
    expect(res.palette).toContain('#000000');
    expect(countFlatFaceColorTris(res, '#000000', model.lidFace.z)).toBeGreaterThan(50);
    expect(checkMeshWatertight(res.lid)).toMatchObject({
      watertight: true,
      boundaryEdges: 0,
      nonManifoldEdges: 0,
      inconsistentWindingEdges: 0,
      components: 1,
    });
  });

  it('Black lid (#000000) + Blue U badge (#0A58CA) adds no border', () => {
    const c = cfg(model.id, 'Urza', BLACK, MAGENTA, ['U']);
    const lay = layoutLidArtwork(c, font, model.lidFace);
    expect(lay.symbols[0].border).toBeUndefined();
    expect(lay.symbols[0].borderColor).toBeUndefined();
  });

  it('auto contrast border stays watertight when flipLid180 is true', () => {
    const c = cfg(model.id, 'Urza, Chief Artificer', BLUE, MAGENTA, ['W', 'U', 'B'], {
      symbolDiameterMm: 16,
      symbolGapMm: 1.5,
      flipLid180: true,
    });
    const res = imprintDeckbox(model, c, font);
    expect(res.palette).toContain('#FFFFFF');
    expect(checkMeshWatertight(res.lid)).toMatchObject({
      watertight: true,
      boundaryEdges: 0,
      nonManifoldEdges: 0,
      inconsistentWindingEdges: 0,
      components: 1,
    });
  });
});
