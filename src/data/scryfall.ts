import type { ManaCode, SymbolLayout } from '../engine/mesh-types';
import { COLOR_IDENTITY_PRESETS } from './presets';

export interface ScryfallCardSummary {
  name: string;
  /** Front-face name for double-faced / split cards ("A // B" -> "A"). */
  displayName: string;
  /** Canonical-order color identity as ManaCode[] (colorless -> ['C']). */
  colorIdentity: ManaCode[];
  manaCost: string;
  typeLine: string;
  presetName?: string;
  recommendedLayout: SymbolLayout;
}

const API = 'https://api.scryfall.com';
const WUBRG: ManaCode[] = ['W', 'U', 'B', 'R', 'G'];

const autocompleteCache = new Map<string, string[]>();
const cardCache = new Map<string, ScryfallCardSummary>();

/** Clears in-memory caches (mainly for tests). */
export function clearScryfallCache(): void {
  autocompleteCache.clear();
  cardCache.clear();
}

async function getJson(url: string, signal?: AbortSignal): Promise<any> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      if (body && typeof body.details === 'string') detail = `: ${body.details}`;
    } catch {
      /* ignore */
    }
    throw new Error(`Scryfall request failed (HTTP ${res.status})${detail}`);
  }
  return res.json();
}

/** Up to ~20 card-name suggestions. Returns [] without fetching for queries shorter than 2 characters. */
export async function autocompleteCards(query: string, signal?: AbortSignal): Promise<string[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const key = q.toLowerCase();
  const cached = autocompleteCache.get(key);
  if (cached) return cached.slice();
  const json = await getJson(`${API}/cards/autocomplete?q=${encodeURIComponent(q)}`, signal);
  const data: string[] = Array.isArray(json?.data) ? json.data.filter((s: unknown) => typeof s === 'string') : [];
  autocompleteCache.set(key, data);
  return data.slice();
}

/** Map a Scryfall `color_identity` array to canonical ManaCode order + matching preset. */
export function resolveColorIdentity(scryfallColors: string[]): {
  codes: ManaCode[];
  presetName?: string;
  layout: SymbolLayout;
} {
  const set = new Set(scryfallColors.map((c) => c.toUpperCase()).filter((c) => WUBRG.includes(c as ManaCode)));
  const wanted: string[] = set.size === 0 ? ['C'] : [...set];
  const preset = COLOR_IDENTITY_PRESETS.find(
    (p) => p.codes.length === wanted.length && p.codes.every((c) => wanted.includes(c)),
  );
  if (preset) return { codes: [...preset.codes], presetName: preset.name, layout: preset.defaultLayout };
  return { codes: WUBRG.filter((c) => set.has(c)), layout: 'row' };
}

/** Look up a card by its exact name and summarize it for the deckbox UI. */
export async function fetchCardByExactName(name: string, signal?: AbortSignal): Promise<ScryfallCardSummary> {
  const n = name.trim();
  if (!n) throw new Error('Card name is empty');
  const key = n.toLowerCase();
  const cached = cardCache.get(key);
  if (cached) return { ...cached, colorIdentity: [...cached.colorIdentity] };

  const card = await getJson(`${API}/cards/named?exact=${encodeURIComponent(n)}`, signal);
  const fullName: string = String(card.name ?? n);
  const face0 = Array.isArray(card.card_faces) ? card.card_faces[0] : undefined;
  const { codes, presetName, layout } = resolveColorIdentity(Array.isArray(card.color_identity) ? card.color_identity : []);
  const summary: ScryfallCardSummary = {
    name: fullName,
    displayName: fullName.split(' // ')[0].trim(),
    colorIdentity: codes,
    manaCost: String(card.mana_cost ?? face0?.mana_cost ?? ''),
    typeLine: String(card.type_line ?? face0?.type_line ?? ''),
    presetName,
    recommendedLayout: layout,
  };
  cardCache.set(key, summary);
  return { ...summary, colorIdentity: [...summary.colorIdentity] };
}
