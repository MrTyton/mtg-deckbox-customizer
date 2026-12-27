import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as opentype from 'opentype.js';
import { unzipSync, strFromU8 } from 'fflate';
import {
  imprintDeckbox,
  exportBatchGeometryOnly3MF,
  exportBatchBundle,
  checkMeshWatertight,
} from '../index';
import type { BatchExportEntry, DeckboxConfig, DeckboxModelData, ManaCode, SerializedDeckboxModel } from '../index';
import { deserializeModel } from '../../data/models';
import { createManaSymbolSpec } from '../../data/mana-symbols';

const root = path.resolve(__dirname, '../../..');
const loadModel = (file: string): DeckboxModelData =>
  deserializeModel(JSON.parse(fs.readFileSync(path.join(root, 'public/models', file), 'utf8')) as SerializedDeckboxModel);
const fb = fs.readFileSync(path.join(root, 'public/fonts/Cinzel-Bold.ttf'));
const font = opentype.parse(fb.buffer.slice(fb.byteOffset, fb.byteOffset + fb.byteLength));

function cfg(model: DeckboxModelData, text: string, c: string, accent: string, codes: ManaCode[]): DeckboxConfig {
  return {
    modelId: model.id,
    caseColor: c,
    lidColor: c,
    claspColor: accent,
    text,
    textColor: accent,
    fontId: 'cinzel-bold',
    fontSizeMm: 12,
    autoFitText: true,
    symbols: codes.map(createManaSymbolSpec),
    symbolLayout: 'inverted-triangle',
    symbolDiameterMm: 16,
    symbolGapMm: 1.5,
    symbolSide: 'left',
    singleLineText: false,
    flipLid180: false,
  };
}

const one = loadModel('snapbox-one.json');
const pro = loadModel('snapbox-pro-token.json');
const entries: BatchExportEntry[] = [
  { label: 'Urza, Chief Artificer', result: imprintDeckbox(one, cfg(one, 'Urza, Chief Artificer', '#000000', '#EC008C', ['W', 'U', 'B']), font) },
  { label: 'Hearthhull', result: imprintDeckbox(pro, cfg(pro, 'Hearthhull', '#5B6579', '#5BC08A', ['B', 'R', 'G']), font) },
  { label: 'Magus Lucea Kane', result: imprintDeckbox(pro, cfg(pro, 'Magus Lucea Kane', '#52307C', '#F7E6C4', ['G', 'U', 'R']), font) },
];

describe('batch export', () => {
  it('combined 3MF: 3 entries only, 9 objects, unified palette, grounded, no overlaps', () => {
    const bytes = exportBatchGeometryOnly3MF(entries, 'Test batch');
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
    const xml = strFromU8(files['3D/3dmodel.model']);
    expect((xml.match(/<m:colorgroup/g) ?? []).length).toBe(1);
    expect((xml.match(/<object /g) ?? []).length).toBe(9);
    expect((xml.match(/<item /g) ?? []).length).toBe(9);
    expect(xml).toContain('name="Hearthhull - Base"');
    expect(xml).toContain('name="Urza, Chief Artificer - Latch"');
    expect(xml).not.toMatch(/project_settings|slic3r|bambu/i);

    // palette = exact union
    const expected = new Set<string>();
    for (const e of entries) for (const h of e.result.palette) expected.add(h.toUpperCase());
    const got = [...xml.matchAll(/<m:color color="(#[0-9A-F]{6})FF"\/>/g)].map((m) => m[1]);
    expect(got.length).toBe(expected.size);
    expect(new Set(got)).toEqual(expected);
    const used = new Set<number>();
    for (const m of xml.matchAll(/p1="(\d+)"/g)) used.add(Number(m[1]));
    for (let i = 0; i < got.length; i++) expect(used.has(i)).toBe(true);
    expect(Math.max(...used)).toBeLessThan(got.length);

    // parse objects & items
    const objRe = /<object id="(\d+)"[^>]*>(.*?)<\/object>/gs;
    const bboxes: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }[] = [];
    const transforms = new Map<number, number[]>();
    for (const m of xml.matchAll(/<item objectid="(\d+)" transform="([^"]+)"/g)) {
      transforms.set(Number(m[1]), m[2].split(' ').map(Number));
    }
    for (const m of xml.matchAll(objRe)) {
      const id = Number(m[1]);
      const t = transforms.get(id)!;
      const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
      for (const vm of m[2].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)) {
        const x = Number(vm[1]) + t[9];
        const y = Number(vm[2]) + t[10];
        const z = Number(vm[3]) + t[11];
        b.minX = Math.min(b.minX, x); b.maxX = Math.max(b.maxX, x);
        b.minY = Math.min(b.minY, y); b.maxY = Math.max(b.maxY, y);
        b.minZ = Math.min(b.minZ, z); b.maxZ = Math.max(b.maxZ, z);
      }
      bboxes.push(b);
    }
    expect(bboxes.length).toBe(9);
    for (const b of bboxes) expect(Math.abs(b.minZ)).toBeLessThan(1e-3);
    for (let i = 0; i < 9; i++)
      for (let j = i + 1; j < 9; j++) {
        const a = bboxes[i];
        const b = bboxes[j];
        const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY && a.minZ < b.maxZ && b.minZ < a.maxZ;
        expect(overlap).toBe(false);
      }
    // boxes are in separate X columns with >= 20mm gap
    const cols = [0, 1, 2].map((k) => {
      const bs = bboxes.slice(k * 3, k * 3 + 3);
      return { minX: Math.min(...bs.map((b) => b.minX)), maxX: Math.max(...bs.map((b) => b.maxX)) };
    });
    for (let k = 1; k < 3; k++) expect(cols[k].minX - cols[k - 1].maxX).toBeGreaterThanOrEqual(19.99);
    // source meshes untouched / still watertight
    for (const e of entries) expect(checkMeshWatertight(e.result.lid).watertight).toBe(true);
  });

  it('bundle: combined 3MF + summary PNG (byte-for-byte) + checklist + boxes/*.3mf with deduped names', () => {
    const png = new Uint8Array(5000).map((_, i) => (i * 31 + 7) & 255);
    png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
    const dup: BatchExportEntry[] = [
      ...entries,
      { label: 'Hearthhull', result: entries[1].result },
      { label: 'Bad/Name:*?', result: entries[0].result },
    ];
    const files = unzipSync(
      exportBatchBundle({ entries: dup, batchName: 'My batch', filamentChecklistText: 'Filaments ✓ ×2', summaryPng: png }),
    );
    expect(Object.keys(files).sort()).toEqual([
      'batch-filaments.txt',
      'batch-summary.png',
      'boxes/Bad-Name---.3mf',
      'boxes/Hearthhull-2.3mf',
      'boxes/Hearthhull.3mf',
      'boxes/Magus Lucea Kane.3mf',
      'boxes/Urza, Chief Artificer.3mf',
      'deckbox-batch-combined.3mf',
    ]);
    expect(strFromU8(files['batch-filaments.txt'])).toBe('Filaments ✓ ×2');
    expect(Array.from(files['batch-summary.png'])).toEqual(Array.from(png));
    const required = ['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels'];
    const combined = unzipSync(files['deckbox-batch-combined.3mf']);
    expect(Object.keys(combined).sort()).toEqual(required);
    const cx = strFromU8(combined['3D/3dmodel.model']);
    expect((cx.match(/<object /g) ?? []).length).toBe(3 * dup.length);
    expect(cx).toContain('<metadata name="Title">My batch</metadata>');
    for (const [name, data] of Object.entries(files)) {
      if (!name.startsWith('boxes/')) continue;
      const inner = unzipSync(data);
      expect(Object.keys(inner).sort()).toEqual(required);
      expect((strFromU8(inner['3D/3dmodel.model']).match(/<object /g) ?? []).length).toBe(3);
    }
  });

  it('throws a clear error on empty batches or empty PNG', () => {
    const png = new Uint8Array([1, 2, 3]);
    expect(() => exportBatchGeometryOnly3MF([])).toThrow(/at least one/i);
    expect(() => exportBatchBundle({ entries: [], batchName: 'x', filamentChecklistText: 'x', summaryPng: png })).toThrow(/at least one/i);
    expect(() => exportBatchBundle({ entries, batchName: 'x', filamentChecklistText: 'x', summaryPng: new Uint8Array(0) })).toThrow(/summary PNG/i);
  });
});
