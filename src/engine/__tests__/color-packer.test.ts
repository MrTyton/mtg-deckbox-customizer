import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as opentype from 'opentype.js';
import { unzipSync, strFromU8 } from 'fflate';
import {
  packColorRuns,
  exportColorRunsBundle,
  imprintDeckbox,
  type PackableBox,
  type DeckboxConfig,
  type DeckboxModelData,
  type ManaCode,
  type SerializedDeckboxModel,
  type PaintedDeckboxResult,
} from '../index';
import { deserializeModel } from '../../data/models';
import { createManaSymbolSpec } from '../../data/mana-symbols';

const root = path.resolve(__dirname, '../../..');
const loadModel = (file: string): DeckboxModelData =>
  deserializeModel(
    JSON.parse(fs.readFileSync(path.join(root, 'public/models', file), 'utf8')) as SerializedDeckboxModel,
  );
const fb = fs.readFileSync(path.join(root, 'public/fonts/Cinzel-Bold.ttf'));
const font = opentype.parse(fb.buffer.slice(fb.byteOffset, fb.byteOffset + fb.byteLength));

function cfg(
  model: DeckboxModelData,
  text: string,
  caseColor: string,
  accent: string,
  codes: ManaCode[],
): DeckboxConfig {
  return {
    modelId: model.id,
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
    symbolDiameterMm: 16,
    symbolGapMm: 1.5,
    symbolSide: 'left',
    singleLineText: false,
    flipLid180: false,
  };
}

describe('packColorRuns', () => {
  it('returns empty array for empty input', () => {
    expect(packColorRuns([])).toEqual([]);
  });

  it('packs 5 boxes totaling 12+ unique colors into <= 9-color runs maximizing shared colors', () => {
    // 5 boxes across 13 distinct colors; should pack cleanly into 2 runs (<= 9 each)
    const boxes: Array<PackableBox<string>> = [
      {
        id: '1',
        label: 'Esper Urza',
        owner: 'Dan',
        colors: ['#000000', '#ec008c', '#f7e6c4', '#0a58ca', '#ffffff', '#a6a9aa'], // 6 colors
        payload: 'urza',
      },
      {
        id: '2',
        label: 'Dimir Yuriko',
        owner: 'Dan',
        colors: ['#000000', '#0a58ca', '#ffffff', '#a6a9aa', '#0086d6'], // 5 colors (shares 4 with Esper -> adds 1 = 7)
        payload: 'yuriko',
      },
      {
        id: '3',
        label: 'Azorius Brago',
        owner: 'Alice',
        colors: ['#000000', '#f7e6c4', '#0a58ca', '#ffffff', '#78c5e7'], // 5 colors (adds 1 to Run 1 -> 8)
        payload: 'brago',
      },
      {
        id: '4',
        label: 'Jund Hearthhull',
        owner: 'Bob',
        colors: ['#5b6579', '#5bc08a', '#a6a9aa', '#000000', '#c12e1f', '#ffffff', '#00ae42'], // 7 colors (opens Run 2)
        payload: 'hearthhull',
      },
      {
        id: '5',
        label: 'Gruul Xenagos',
        owner: 'Bob',
        colors: ['#52307c', '#fec600', '#00ae42', '#ffffff', '#c12e1f'], // 5 colors (shares 3 with Jund -> 7+2=9 in Run 2)
        payload: 'xenagos',
      },
    ];
    // Total unique colors across all 5 boxes:
    const totalUnique = new Set(boxes.flatMap((b) => b.colors.map((c) => c.toUpperCase())));
    expect(totalUnique.size).toBeGreaterThanOrEqual(12);

    const runs = packColorRuns(boxes, 9);
    expect(runs.length).toBe(2);
    expect(runs.map((r) => r.runIndex)).toEqual([1, 2]);
    for (const r of runs) {
      expect(r.exceedsLimit).toBe(false);
      expect(r.colors.length).toBeLessThanOrEqual(9);
      for (const hex of r.colors) expect(hex).toMatch(/^#[0-9A-F]{6}$/);
    }
    const packedIds = runs.flatMap((r) => r.items.map((i) => i.id)).sort();
    expect(packedIds).toEqual(['1', '2', '3', '4', '5']);
  });

  it('isolates a single box with > maxColors with exceedsLimit: true without throwing', () => {
    const tenColors = [
      '#000000', '#FFFFFF', '#EC008C', '#0A58CA', '#C12E1F',
      '#00AE42', '#F7E6C4', '#A6A9AA', '#5BC08A', '#52307C',
    ];
    const boxes: Array<PackableBox<number>> = [
      { id: 'big', label: 'Rainbow Monster', colors: tenColors, payload: 1 },
      { id: 'small', label: 'Mono Black', colors: ['#000000', '#A6A9AA'], payload: 2 },
    ];
    const runs = packColorRuns(boxes, 9);
    expect(runs.length).toBe(2);
    const bigRun = runs.find((r) => r.items.some((i) => i.id === 'big'))!;
    const smallRun = runs.find((r) => r.items.some((i) => i.id === 'small'))!;
    expect(bigRun.exceedsLimit).toBe(true);
    expect(bigRun.colors.length).toBe(10);
    expect(bigRun.items.length).toBe(1);
    expect(smallRun.exceedsLimit).toBe(false);
    expect(smallRun.colors.length).toBe(2);
  });
});

describe('exportColorRunsBundle', () => {
  it('throws when runs is empty', () => {
    expect(() =>
      exportColorRunsBundle({ runs: [], manifestCsv: '', packingListHtml: '' }),
    ).toThrow(/at least one run/i);
  });

  it('produces valid multi-run zip with run-N/*, manifest.csv, packing-list.html, byte-identical PNGs, and <=9 color 3MFs', () => {
    const one = loadModel('snapbox-one.json');
    const pro = loadModel('snapbox-pro-token.json');

    const built: Array<PackableBox<PaintedDeckboxResult>> = [
      {
        id: 'b1',
        label: '[Dan] Urza, Chief Artificer',
        owner: 'Dan',
        payload: imprintDeckbox(one, cfg(one, 'Urza, Chief Artificer', '#000000', '#EC008C', ['W', 'U', 'B']), font),
        colors: [],
      },
      {
        id: 'b2',
        label: '[Dan] Hearthhull',
        owner: 'Dan',
        payload: imprintDeckbox(pro, cfg(pro, 'Hearthhull', '#5B6579', '#5BC08A', ['B', 'R', 'G']), font),
        colors: [],
      },
      {
        id: 'b3',
        label: '[Alice] Magus Lucea Kane',
        owner: 'Alice',
        payload: imprintDeckbox(pro, cfg(pro, 'Magus Lucea Kane', '#52307C', '#F7E6C4', ['G', 'U', 'R']), font),
        colors: [],
      },
      {
        id: 'b4',
        label: '[Bob] Sauron',
        owner: 'Bob',
        payload: imprintDeckbox(one, cfg(one, 'Sauron', '#000000', '#FF6A13', ['U', 'B', 'R']), font),
        colors: [],
      },
    ];
    for (const b of built) b.colors = b.payload.palette;

    const totalUnique = new Set(built.flatMap((b) => b.colors));
    expect(totalUnique.size).toBeGreaterThan(9);

    const packed = packColorRuns(built, 9);
    expect(packed.length).toBe(2);

    const pngs = packed.map((r) => {
      const buf = new Uint8Array(2048).map((_, i) => (i * (17 + r.runIndex) + 3) & 255);
      buf.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
      return buf;
    });

    const zipBytes = exportColorRunsBundle({
      runs: packed.map((r, idx) => ({
        runIndex: r.runIndex,
        colors: r.colors,
        entries: r.items.map((it) => ({ label: it.label, result: it.payload })),
        setupPng: pngs[idx],
        setupText: `Run ${r.runIndex} setup (${r.colors.length} colors)`,
      })),
      manifestCsv: 'run,owner,box\n1,Dan,Urza\n',
      packingListHtml: '<html><body>Packing List</body></html>',
    });

    const files = unzipSync(zipBytes);
    const expectedKeys = [
      'manifest.csv',
      'packing-list.html',
      ...packed.flatMap((r) => [
        `run-${r.runIndex}/run-${r.runIndex}-${r.colors.length}colors.3mf`,
        `run-${r.runIndex}/run-${r.runIndex}-setup.png`,
        `run-${r.runIndex}/run-${r.runIndex}-setup.txt`,
      ]),
    ].sort();
    expect(Object.keys(files).sort()).toEqual(expectedKeys);

    expect(strFromU8(files['manifest.csv'])).toBe('run,owner,box\n1,Dan,Urza\n');
    expect(strFromU8(files['packing-list.html'])).toBe('<html><body>Packing List</body></html>');

    packed.forEach((r, idx) => {
      const pngKey = `run-${r.runIndex}/run-${r.runIndex}-setup.png`;
      expect(Array.from(files[pngKey])).toEqual(Array.from(pngs[idx]));

      const txtKey = `run-${r.runIndex}/run-${r.runIndex}-setup.txt`;
      expect(strFromU8(files[txtKey])).toBe(`Run ${r.runIndex} setup (${r.colors.length} colors)`);

      const mfKey = `run-${r.runIndex}/run-${r.runIndex}-${r.colors.length}colors.3mf`;
      const inner = unzipSync(files[mfKey]);
      expect(Object.keys(inner).sort()).toEqual([
        '3D/3dmodel.model',
        '[Content_Types].xml',
        '_rels/.rels',
      ]);
      const xml = strFromU8(inner['3D/3dmodel.model']);
      const colors = [...xml.matchAll(/<m:color color="(#[0-9A-F]{6})FF"\/>/g)].map((m) => m[1]);
      expect(colors.length).toBeLessThanOrEqual(9);
      expect(colors.length).toBe(r.colors.length);
      expect((xml.match(/<object /g) ?? []).length).toBe(r.items.length * 3);
    });
  });
});
