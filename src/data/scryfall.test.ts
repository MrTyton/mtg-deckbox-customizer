import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autocompleteCards, clearScryfallCache, fetchCardByExactName } from './scryfall';

function mockFetch(handler: (url: string) => { status?: number; body: unknown }) {
  const fn = vi.fn(async (input: unknown) => {
    const { status = 200, body } = handler(String(input));
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
  });
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

const realFetch = globalThis.fetch;
beforeEach(() => clearScryfallCache());
afterEach(() => {
  globalThis.fetch = realFetch;
});

const card = (name: string, ci: string[], extra: Record<string, unknown> = {}) => ({
  name,
  color_identity: ci,
  mana_cost: '{2}{U}',
  type_line: 'Legendary Creature',
  ...extra,
});

describe('autocompleteCards', () => {
  it('short-circuits queries under 2 chars with no fetch', async () => {
    const f = mockFetch(() => ({ body: { data: [] } }));
    expect(await autocompleteCards('')).toEqual([]);
    expect(await autocompleteCards(' u ')).toEqual([]);
    expect(f).toHaveBeenCalledTimes(0);
  });

  it('calls the API with an encoded query and caches by lowercased trimmed query', async () => {
    const f = mockFetch(() => ({ body: { data: ['Urza, Chief Artificer', 'Urza, Lord Protector'] } }));
    const a = await autocompleteCards('  Urza, Ch ');
    const b = await autocompleteCards('urza, ch');
    expect(a).toEqual(['Urza, Chief Artificer', 'Urza, Lord Protector']);
    expect(b).toEqual(a);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0])).toBe('https://api.scryfall.com/cards/autocomplete?q=Urza%2C%20Ch');
  });

  it('throws on non-OK status', async () => {
    mockFetch(() => ({ status: 500, body: {} }));
    await expect(autocompleteCards('urza')).rejects.toThrow(/HTTP 500/);
  });

  it('passes the AbortSignal through to fetch', async () => {
    const f = mockFetch(() => ({ body: { data: [] } }));
    const ac = new AbortController();
    await autocompleteCards('urza', ac.signal);
    expect((f.mock.calls[0] as unknown[])[1]).toMatchObject({ signal: ac.signal });
  });
});

describe('fetchCardByExactName', () => {
  const cases: Array<[string, string[], string[], string, string]> = [
    ['Urza, Chief Artificer', ['B', 'U', 'W'], ['W', 'U', 'B'], 'inverted-triangle', 'Esper'],
    ['Hearthhull, the Worldseed', ['B', 'G', 'R'], ['B', 'R', 'G'], 'inverted-triangle', 'Jund'],
    ['Magus Lucea Kane', ['G', 'R', 'U'], ['G', 'U', 'R'], 'inverted-triangle', 'Temur'],
    ['Karn, Silver Golem', [], ['C'], 'row', 'Colorless'],
    ['Sol Ring', [], ['C'], 'row', 'Colorless'],
    ['Niv-Mizzet, Parun', ['R', 'U'], ['U', 'R'], 'row', 'Izzet'],
  ];
  for (const [name, ci, codes, layout, preset] of cases) {
    it(`${name} -> ${preset}`, async () => {
      mockFetch(() => ({ body: card(name, ci) }));
      const c = await fetchCardByExactName(name);
      expect(c.colorIdentity).toEqual(codes);
      expect(c.recommendedLayout).toBe(layout);
      expect(c.presetName).toBe(preset);
      expect(c.displayName).toBe(name);
      expect(c.manaCost).toBe('{2}{U}');
    });
  }

  it('four-color identity falls back to WUBRG order with row layout and no preset', async () => {
    mockFetch(() => ({ body: card('Atraxa', ['G', 'W', 'U', 'B']) }));
    const c = await fetchCardByExactName('Atraxa');
    expect(c.colorIdentity).toEqual(['W', 'U', 'B', 'G']);
    expect(c.presetName).toBeUndefined();
    expect(c.recommendedLayout).toBe('row');
  });

  it('caches by lowercased trimmed name and encodes the URL', async () => {
    const f = mockFetch(() => ({ body: card('Sol Ring', []) }));
    await fetchCardByExactName('Sol Ring');
    await fetchCardByExactName('  sol ring ');
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0])).toBe('https://api.scryfall.com/cards/named?exact=Sol%20Ring');
  });

  it('splits double-faced cards to the front face and reads face data when top-level is absent', async () => {
    mockFetch(() => ({
      body: {
        name: 'Delver of Secrets // Insectile Aberration',
        color_identity: ['U'],
        card_faces: [
          { name: 'Delver of Secrets', mana_cost: '{U}', type_line: 'Creature — Human Wizard' },
          { name: 'Insectile Aberration', mana_cost: '', type_line: 'Creature — Human Insect' },
        ],
      },
    }));
    const c = await fetchCardByExactName('Delver of Secrets // Insectile Aberration');
    expect(c.name).toBe('Delver of Secrets // Insectile Aberration');
    expect(c.displayName).toBe('Delver of Secrets');
    expect(c.manaCost).toBe('{U}');
    expect(c.typeLine).toBe('Creature — Human Wizard');
    expect(c.colorIdentity).toEqual(['U']);
    expect(c.presetName).toBe('Blue');
  });

  it('throws a clear error on 404', async () => {
    mockFetch(() => ({ status: 404, body: { details: 'No cards found matching "zzz"' } }));
    await expect(fetchCardByExactName('zzz')).rejects.toThrow(/HTTP 404.*No cards found/);
  });
});
