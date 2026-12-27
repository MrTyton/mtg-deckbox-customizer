import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as opentype from 'opentype.js';
import { imprintDeckbox, checkMeshWatertight } from '../engine/index';
import type { DeckboxConfig, SerializedDeckboxModel } from '../engine/index';
import { deserializeModel } from './models';
import { createManaSymbolSpec } from './mana-symbols';
import { FONT_OPTIONS } from './fonts';

const root = path.resolve(__dirname, '../..');
const model = deserializeModel(JSON.parse(fs.readFileSync(path.join(root, 'public/models/snapbox-one.json'), 'utf8')) as SerializedDeckboxModel);

describe('bundled fonts', () => {
  it('first font is Beleren and categories are the 4 expected groups', () => {
    expect(FONT_OPTIONS[0].id).toBe('beleren-bold');
    expect(new Set(FONT_OPTIONS.map((f) => f.category))).toEqual(
      new Set(['MTG & Fantasy', 'Sci-Fi & Movie', 'Gothic & Horror', 'Display & Classic']),
    );
    expect(new Set(FONT_OPTIONS.map((f) => f.id)).size).toBe(FONT_OPTIONS.length);
  });

  for (const opt of FONT_OPTIONS) {
    it(`${opt.id}: static, outlines non-empty, imprints into a watertight lid`, () => {
      const file = path.join(root, 'public/fonts', opt.url.split('/').pop() as string);
      const buf = fs.readFileSync(file);
      const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      expect((font.tables as Record<string, unknown>).fvar).toBeUndefined();
      expect(font.getPath('Urza, Chief Artificer', 0, 0, 20).commands.length).toBeGreaterThan(0);
      const config: DeckboxConfig = {
        modelId: model.id,
        caseColor: '#000000',
        lidColor: '#000000',
        claspColor: '#EC008C',
        text: 'Urza, Chief Artificer',
        textColor: '#EC008C',
        fontId: opt.id,
        fontSizeMm: 12,
        autoFitText: true,
        symbols: (['W', 'U', 'B'] as const).map(createManaSymbolSpec),
        symbolLayout: 'inverted-triangle',
        symbolDiameterMm: 14,
        symbolGapMm: 2,
        symbolSide: 'left',
        singleLineText: false,
        flipLid180: false,
      };
      const result = imprintDeckbox(model, config, font);
      const rep = checkMeshWatertight(result.lid);
      expect(rep.boundaryEdges).toBe(0);
      expect(rep.nonManifoldEdges).toBe(0);
      expect(rep.inconsistentWindingEdges).toBe(0);
      expect(rep.components).toBe(1);
    });
  }
});

