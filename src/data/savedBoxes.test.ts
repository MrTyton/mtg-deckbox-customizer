import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeckboxConfig } from '../engine/mesh-types';
import {
  SAVED_BOXES_STORAGE_KEY,
  configsMatch,
  createSavedBoxEntry,
  loadSavedBoxes,
  saveSavedBoxes,
  type SavedDeckbox,
} from './savedBoxes';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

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

const originalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function setMockStorage(storage: Storage | undefined) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
}

beforeEach(() => {
  setMockStorage(createMemoryStorage());
});

afterEach(() => {
  if (originalStorageDescriptor) {
    Object.defineProperty(globalThis, 'localStorage', originalStorageDescriptor);
  } else {
    delete (globalThis as Record<string, unknown>).localStorage;
  }
});

describe('savedBoxes persistence', () => {
  it('round-trips saved boxes through localStorage', () => {
    const entry1 = createSavedBoxEntry(makeConfig(), null, ['#000000', '#EC008C'], 'box-1', '  Dan  ');
    const entry2 = createSavedBoxEntry(
      makeConfig({ modelId: 'snapbox-pro-none', text: 'Hearthhull', flipLid180: true, singleLineText: true }),
      'Seele-Two.otf',
      ['#5B6579', '#5BC08A'],
      'box-2',
      '   ',
    );

    expect(entry1.owner).toBe('Dan');
    expect('owner' in entry2).toBe(false);

    saveSavedBoxes([entry1, entry2]);
    const loaded = loadSavedBoxes();

    expect(loaded).toEqual([entry1, entry2]);
    expect(loaded[0].owner).toBe('Dan');
    expect('owner' in loaded[1]).toBe(false);
  });

  it('deep-copies symbols and strips customFontBuffer in createSavedBoxEntry and saveSavedBoxes', () => {
    const cfg = makeConfig({ customFontBuffer: new ArrayBuffer(16) });
    const entry = createSavedBoxEntry(cfg, 'Custom.ttf', ['#000000']);

    expect('customFontBuffer' in entry.config).toBe(false);
    expect(entry.customFontName).toBe('Custom.ttf');
    expect(typeof entry.savedAt).toBe('number');
    expect(entry.id.length).toBeGreaterThan(0);

    // Mutating original symbols must not mutate saved entry
    cfg.symbols[0].badgeColor = '#FF0000';
    expect(entry.config.symbols[0].badgeColor).toBe('#F7E6C4');

    // Even if customFontBuffer is accidentally attached before saveSavedBoxes, it is stripped
    const dirtyEntry: SavedDeckbox = {
      ...entry,
      config: { ...entry.config, customFontBuffer: new ArrayBuffer(8) } as SavedDeckbox['config'],
    };
    saveSavedBoxes([dirtyEntry]);
    const raw = globalThis.localStorage.getItem(SAVED_BOXES_STORAGE_KEY)!;
    expect(raw).not.toContain('customFontBuffer');
    const loaded = loadSavedBoxes();
    expect(loaded).toHaveLength(1);
    expect('customFontBuffer' in loaded[0].config).toBe(false);
  });

  it('defaults missing singleLineText and flipLid180 to false on load', () => {
    const legacyConfig = { ...makeConfig() } as Record<string, unknown>;
    delete legacyConfig.singleLineText;
    delete legacyConfig.flipLid180;

    globalThis.localStorage.setItem(
      SAVED_BOXES_STORAGE_KEY,
      JSON.stringify([
        {
          id: 'legacy-1',
          savedAt: 1700000000000,
          config: legacyConfig,
          customFontName: null,
          colors: ['#000000'],
        },
      ]),
    );

    const loaded = loadSavedBoxes();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].config.singleLineText).toBe(false);
    expect(loaded[0].config.flipLid180).toBe(false);
  });

  it('returns [] on corrupt JSON and drops individual corrupt entries gracefully', () => {
    globalThis.localStorage.setItem(SAVED_BOXES_STORAGE_KEY, '{not valid json');
    expect(loadSavedBoxes()).toEqual([]);

    globalThis.localStorage.setItem(SAVED_BOXES_STORAGE_KEY, JSON.stringify({ not: 'an array' }));
    expect(loadSavedBoxes()).toEqual([]);

    const good = createSavedBoxEntry(makeConfig(), null, ['#000000'], 'good-1');
    globalThis.localStorage.setItem(
      SAVED_BOXES_STORAGE_KEY,
      JSON.stringify([
        null,
        { id: '', config: good.config },
        { id: 'bad-model', config: { ...good.config, modelId: 'unknown-box' } },
        { id: 'bad-symbol', config: { ...good.config, symbols: [{ code: 'Z', badgeColor: '#000', iconColor: '#FFF' }] } },
        good,
      ]),
    );

    const loaded = loadSavedBoxes();
    expect(loaded).toEqual([good]);
  });

  it('handles missing or throwing localStorage without throwing', () => {
    setMockStorage(undefined);
    expect(loadSavedBoxes()).toEqual([]);
    expect(() => saveSavedBoxes([createSavedBoxEntry(makeConfig(), null, [])])).not.toThrow();

    const throwingStorage = createMemoryStorage();
    throwingStorage.getItem = () => {
      throw new Error('SecurityError');
    };
    throwingStorage.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    setMockStorage(throwingStorage);
    expect(loadSavedBoxes()).toEqual([]);
    expect(() => saveSavedBoxes([createSavedBoxEntry(makeConfig(), null, [])])).not.toThrow();
  });

  it('configsMatch compares configs reliably', () => {
    const a = createSavedBoxEntry(makeConfig(), null, []).config;
    const b = createSavedBoxEntry(makeConfig(), null, []).config;
    expect(configsMatch(a, b)).toBe(true);

    // Different property insertion order still matches
    const reordered = {
      flipLid180: b.flipLid180,
      singleLineText: b.singleLineText,
      symbolSide: b.symbolSide,
      symbolGapMm: b.symbolGapMm,
      symbolDiameterMm: b.symbolDiameterMm,
      symbolLayout: b.symbolLayout,
      symbols: b.symbols.map((s) => ({ iconColor: s.iconColor, badgeColor: s.badgeColor, code: s.code })),
      autoFitText: b.autoFitText,
      fontSizeMm: b.fontSizeMm,
      fontId: b.fontId,
      textColor: b.textColor,
      text: b.text,
      claspColor: b.claspColor,
      lidColor: b.lidColor,
      caseColor: b.caseColor,
      modelId: b.modelId,
    };
    expect(configsMatch(a, reordered)).toBe(true);

    expect(configsMatch(a, { ...b, text: 'Other Commander' })).toBe(false);
    expect(configsMatch(a, { ...b, flipLid180: true })).toBe(false);
    expect(configsMatch(a, { ...b, symbols: b.symbols.slice(0, 2) })).toBe(false);
  });
});
