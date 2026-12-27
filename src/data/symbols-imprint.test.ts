import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as opentype from 'opentype.js';
import { imprintDeckbox, checkMeshWatertight } from '../engine/index';
import type { DeckboxConfig, ManaCode, SerializedDeckboxModel } from '../engine/index';
import { deserializeModel } from './models';
import { createManaSymbolSpec } from './mana-symbols';

const root = path.resolve(__dirname, '../..');
const fbuf = fs.readFileSync(path.join(root, 'public/fonts/Cinzel-Bold.ttf'));
const font = opentype.parse(fbuf.buffer.slice(fbuf.byteOffset, fbuf.byteOffset + fbuf.byteLength));

const MODELS = ['snapbox-one.json', 'snapbox-pro-token.json'];
const SETS: ManaCode[][] = [['W'], ['U'], ['B'], ['R'], ['G'], ['C'], ['W', 'U', 'B', 'R', 'G'], ['C', 'R', 'G']];

for (const file of MODELS) {
  const model = deserializeModel(JSON.parse(fs.readFileSync(path.join(root, 'public/models', file), 'utf8')) as SerializedDeckboxModel);
  describe(`official mana symbols imprint on ${file}`, () => {
    for (const codes of SETS) {
      it(`${codes.join('')} -> watertight single-component lid`, () => {
        const config: DeckboxConfig = {
          modelId: model.id,
          caseColor: '#000000',
          lidColor: '#000000',
          claspColor: '#EC008C',
          text: 'Urza, Chief Artificer',
          textColor: '#EC008C',
          fontId: 'cinzel-bold',
          fontSizeMm: 12,
          autoFitText: true,
          symbols: codes.map(createManaSymbolSpec),
          symbolLayout: codes.length === 5 ? 'row' : 'inverted-triangle',
          symbolDiameterMm: 14,
          symbolGapMm: 2,
          symbolSide: 'left',
          singleLineText: false,
          flipLid180: false,
        };
        const result = imprintDeckbox(model, config, font);
        const rep = checkMeshWatertight(result.lid);
        expect(result.stats.warnings.filter((w: string) => !/scaled to/.test(w))).toEqual([]);
        expect(rep.boundaryEdges).toBe(0);
        expect(rep.nonManifoldEdges).toBe(0);
        expect(rep.inconsistentWindingEdges).toBe(0);
        expect(rep.components).toBe(1);
      });
    }
  });
}


