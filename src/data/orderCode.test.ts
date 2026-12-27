import { describe, expect, it } from 'vitest';
import type { DeckboxConfig, DeckboxModelId } from '../engine/mesh-types';
import { FONT_OPTIONS } from './fonts';
import { MODEL_META } from './models';
import { decodeOrderInput, encodeBatchCode, encodeBoxCode } from './orderCode';

function makeConfig(overrides: Partial<DeckboxConfig> = {}): DeckboxConfig {
  return {
    modelId: 'snapbox-one',
    caseColor: '#000000',
    lidColor: '#000000',
    claspColor: '#EC008C',
    text: 'Urza, Chief Artificer',
    textColor: '#EC008C',
    fontId: 'beleren-bold',
    fontSizeMm: 12,
    autoFitText: true,
    symbols: [
      { code: 'W', badgeColor: '#F7E6C4', iconColor: '#000000' },
      { code: 'U', badgeColor: '#0A58CA', iconColor: '#FFFFFF' },
      { code: 'B', badgeColor: '#A6A9AA', iconColor: '#000000' },
    ],
    symbolLayout: 'inverted-triangle',
    symbolDiameterMm: 16,
    symbolGapMm: 1.5,
    symbolSide: 'left',
    singleLineText: false,
    flipLid180: false,
    ...overrides,
  };
}

describe('orderCode codec', () => {
  it('encodes a typical single box under 220 chars and round-trips losslessly', () => {
    const cfg = makeConfig();
    const code = encodeBoxCode(cfg);

    expect(code).toMatch(/^SBX1:[A-Za-z0-9_-]+\.[0-9a-f]{4}$/);
    expect(code.length).toBeLessThan(220);

    const decoded = decodeOrderInput(code);
    expect(decoded.errors).toEqual([]);
    expect(decoded.items).toHaveLength(1);
    expect(decoded.items[0].owner).toBe('');
    expect(decoded.items[0].config).toEqual(cfg);
  });

  it('round-trips all 6 models, singleLineText, flipLid180, custom hex colors, and non-ASCII text', () => {
    const modelIds: DeckboxModelId[] = MODEL_META.map((m) => m.id);
    expect(modelIds).toHaveLength(6);

    for (const modelId of modelIds) {
      const cfg = makeConfig({
        modelId,
        caseColor: '#1234AB',
        lidColor: '#F0E1D2',
        claspColor: '#C12E1F',
        text: 'Sauron — Barad-dûr',
        textColor: '#5BC08A',
        fontId: 'pirata-one',
        fontSizeMm: 10.5,
        autoFitText: false,
        symbols: [
          { code: 'U', badgeColor: '#112233', iconColor: '#DDEEFF' },
          { code: 'B', badgeColor: '#A6A9AA', iconColor: '#FFFFFF' },
          { code: 'R', badgeColor: '#C12E1F', iconColor: '#000000' },
        ],
        symbolLayout: 'row',
        symbolDiameterMm: 14.5,
        symbolGapMm: 2,
        symbolSide: 'right',
        singleLineText: true,
        flipLid180: true,
      });

      const code = encodeBoxCode(cfg);
      const decoded = decodeOrderInput(code);
      expect(decoded.errors).toEqual([]);
      expect(decoded.items).toHaveLength(1);
      expect(decoded.items[0].config).toEqual(cfg);
    }
  });

  it('encodeBatchCode uses SBX1 for 1 box, SBXB1 for multiple, and throws on empty', () => {
    expect(() => encodeBatchCode([])).toThrow();

    const one = makeConfig({ text: 'Solo Box' });
    expect(encodeBatchCode([one])).toMatch(/^SBX1:/);

    const two = makeConfig({ modelId: 'snapbox-pro-token', text: 'Hearthhull', flipLid180: true });
    const three = makeConfig({ modelId: 'snapbox-pro-none', text: 'Magus Lucea Kane', singleLineText: true });
    const batchCode = encodeBatchCode([one, two, three]);
    expect(batchCode).toMatch(/^SBXB1:[A-Za-z0-9_-]+\.[0-9a-f]{4}$/);

    const decoded = decodeOrderInput(batchCode);
    expect(decoded.errors).toEqual([]);
    expect(decoded.items.map((i) => i.config)).toEqual([one, two, three]);
  });

  it('parses multi-line owner-tagged input and falls back to defaultOwner', () => {
    const c1 = makeConfig({ text: 'Urza, Chief Artificer' });
    const c2 = makeConfig({ modelId: 'snapbox-pro-token', text: 'Hearthhull' });
    const c3 = makeConfig({ modelId: 'snapbox-one-toploader', text: 'Kiora' });
    const c4 = makeConfig({ modelId: 'snapbox-pro-toploader', text: 'Sauron — Barad-dûr' });

    const raw = [
      '',
      `Dan: ${encodeBoxCode(c1)}`,
      `Order #104 | ${encodeBatchCode([c2, c3])}`,
      encodeBoxCode(c4),
      '   ',
    ].join('\n');

    const decoded = decodeOrderInput(raw, 'Walk-in');
    expect(decoded.errors).toEqual([]);
    expect(decoded.items).toHaveLength(4);
    expect(decoded.items[0]).toEqual({ owner: 'Dan', config: c1 });
    expect(decoded.items[1]).toEqual({ owner: 'Order #104', config: c2 });
    expect(decoded.items[2]).toEqual({ owner: 'Order #104', config: c3 });
    expect(decoded.items[3]).toEqual({ owner: 'Walk-in', config: c4 });
  });

  it('detects CRC corruption and reports malformed tokens cleanly per line without throwing', () => {
    const valid = encodeBoxCode(makeConfig());
    // Flip last hex digit of CRC
    const lastChar = valid.slice(-1);
    const badChar = lastChar === '0' ? '1' : '0';
    const corruptedCrc = valid.slice(0, -1) + badChar;

    // Flip a character inside the payload while keeping the old CRC
    const colonIdx = valid.indexOf(':');
    const payloadChar = valid[colonIdx + 1] === 'A' ? 'B' : 'A';
    const corruptedPayload = valid.slice(0, colonIdx + 1) + payloadChar + valid.slice(colonIdx + 2);

    const input = [
      `Alice: ${valid}`,
      `Bob: ${corruptedCrc}`,
      `Carol: ${corruptedPayload}`,
      'Not a code at all',
      'SBX1:truncated',
    ].join('\n');

    const decoded = decodeOrderInput(input);
    expect(decoded.items).toHaveLength(1);
    expect(decoded.items[0].owner).toBe('Alice');
    expect(decoded.errors).toHaveLength(4);
    expect(decoded.errors[0]).toMatch(/Line 2.*checksum/i);
    expect(decoded.errors[1]).toMatch(/Line 3.*checksum/i);
    expect(decoded.errors[2]).toMatch(/Line 4/);
    expect(decoded.errors[3]).toMatch(/Line 5/);
  });

  it('falls back to FONT_OPTIONS[0].id when decoding an unknown fontId', () => {
    const cfg = makeConfig({ fontId: 'nonexistent-custom-font' });
    const code = encodeBoxCode(cfg);
    const decoded = decodeOrderInput(code);
    expect(decoded.errors).toEqual([]);
    expect(decoded.items).toHaveLength(1);
    expect(decoded.items[0].config.fontId).toBe(FONT_OPTIONS[0].id);
  });
});
