import type { DeckboxConfig, DeckboxModelId, ManaCode, ManaSymbolSpec, SymbolLayout } from '../engine/mesh-types';

export type SerializableDeckboxConfig = Omit<DeckboxConfig, 'customFontBuffer'>;

export interface SavedDeckbox {
  id: string;
  savedAt: number;
  config: SerializableDeckboxConfig;
  customFontName: string | null;
  colors: string[];
  owner?: string;
}

export const SAVED_BOXES_STORAGE_KEY = 'mtg-deckbox-customizer:saved-boxes:v1';

const VALID_MODEL_IDS = new Set<DeckboxModelId>([
  'snapbox-one',
  'snapbox-one-toploader',
  'snapbox-one-none',
  'snapbox-pro-token',
  'snapbox-pro-toploader',
  'snapbox-pro-none',
]);

const VALID_MANA_CODES = new Set<ManaCode>(['W', 'U', 'B', 'R', 'G', 'C']);

const VALID_LAYOUTS = new Set<SymbolLayout>(['row', 'inverted-triangle', 'triangle', 'column']);

function getStorage(): Storage | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) return null;
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function stripCustomFontBuffer(config: DeckboxConfig | SerializableDeckboxConfig): SerializableDeckboxConfig {
  const copy = { ...(config as DeckboxConfig) };
  delete copy.customFontBuffer;
  return {
    ...copy,
    symbols: Array.isArray(copy.symbols) ? copy.symbols.map((s) => ({ ...s })) : [],
  };
}

function isValidSymbol(value: unknown): value is ManaSymbolSpec {
  if (!value || typeof value !== 'object') return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.code === 'string' &&
    VALID_MANA_CODES.has(s.code as ManaCode) &&
    typeof s.badgeColor === 'string' &&
    typeof s.iconColor === 'string'
  );
}

function normalizeConfig(raw: unknown): SerializableDeckboxConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;

  if (typeof c.modelId !== 'string' || !VALID_MODEL_IDS.has(c.modelId as DeckboxModelId)) return null;
  if (typeof c.caseColor !== 'string') return null;
  if (typeof c.lidColor !== 'string') return null;
  if (typeof c.claspColor !== 'string') return null;
  if (typeof c.text !== 'string') return null;
  if (typeof c.textColor !== 'string') return null;
  if (typeof c.fontId !== 'string') return null;
  if (typeof c.fontSizeMm !== 'number' || !Number.isFinite(c.fontSizeMm)) return null;
  if (typeof c.autoFitText !== 'boolean') return null;
  if (!Array.isArray(c.symbols) || !c.symbols.every(isValidSymbol)) return null;
  if (typeof c.symbolLayout !== 'string' || !VALID_LAYOUTS.has(c.symbolLayout as SymbolLayout)) return null;
  if (typeof c.symbolDiameterMm !== 'number' || !Number.isFinite(c.symbolDiameterMm)) return null;
  if (typeof c.symbolGapMm !== 'number' || !Number.isFinite(c.symbolGapMm)) return null;
  if (c.symbolSide !== 'left' && c.symbolSide !== 'right') return null;

  return {
    modelId: c.modelId as DeckboxModelId,
    caseColor: c.caseColor,
    lidColor: c.lidColor,
    claspColor: c.claspColor,
    text: c.text,
    textColor: c.textColor,
    fontId: c.fontId,
    fontSizeMm: c.fontSizeMm,
    autoFitText: c.autoFitText,
    symbols: c.symbols.map((s) => ({
      code: s.code,
      badgeColor: s.badgeColor,
      iconColor: s.iconColor,
    })),
    symbolLayout: c.symbolLayout as SymbolLayout,
    symbolDiameterMm: c.symbolDiameterMm,
    symbolGapMm: c.symbolGapMm,
    symbolSide: c.symbolSide,
    singleLineText: typeof c.singleLineText === 'boolean' ? c.singleLineText : false,
    flipLid180: typeof c.flipLid180 === 'boolean' ? c.flipLid180 : false,
  };
}

function normalizeSavedEntry(raw: unknown): SavedDeckbox | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !item.id.trim()) return null;
  const config = normalizeConfig(item.config);
  if (!config) return null;

  const savedAt = typeof item.savedAt === 'number' && Number.isFinite(item.savedAt) ? item.savedAt : Date.now();
  const customFontName = typeof item.customFontName === 'string' ? item.customFontName : null;
  const colors = Array.isArray(item.colors)
    ? item.colors.filter((x): x is string => typeof x === 'string')
    : [];
  const owner = typeof item.owner === 'string' && item.owner.trim() ? item.owner.trim() : undefined;

  const entry: SavedDeckbox = {
    id: item.id,
    savedAt,
    config,
    customFontName,
    colors,
  };
  if (owner !== undefined) entry.owner = owner;
  return entry;
}

/**
 * Loads saved deckboxes from `localStorage`.
 * Returns `[]` if unavailable, corrupt, or invalid, and drops individual corrupt entries gracefully.
 */
export function loadSavedBoxes(): SavedDeckbox[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(SAVED_BOXES_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: SavedDeckbox[] = [];
    for (const item of parsed) {
      const normalized = normalizeSavedEntry(item);
      if (normalized) valid.push(normalized);
    }
    return valid;
  } catch {
    return [];
  }
}

/**
 * Persists saved deckboxes to `localStorage`, stripping any accidental `customFontBuffer`.
 * Silently ignores storage errors (private mode, quota exceeded, missing storage).
 */
export function saveSavedBoxes(boxes: SavedDeckbox[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const sanitized: SavedDeckbox[] = boxes.map((box) => {
      const entry: SavedDeckbox = {
        id: box.id,
        savedAt: box.savedAt,
        config: stripCustomFontBuffer(box.config),
        customFontName: box.customFontName ?? null,
        colors: Array.isArray(box.colors) ? [...box.colors] : [],
      };
      if (typeof box.owner === 'string' && box.owner.trim()) {
        entry.owner = box.owner.trim();
      }
      return entry;
    });
    storage.setItem(SAVED_BOXES_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore quota / security / private-mode storage errors
  }
}

function generateId(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `box-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Creates a clean `SavedDeckbox` snapshot (deep-copies `symbols`, strips `customFontBuffer`, sets `savedAt`).
 */
export function createSavedBoxEntry(
  config: DeckboxConfig,
  customFontName: string | null,
  colors: string[],
  id?: string,
  owner?: string,
): SavedDeckbox {
  const entry: SavedDeckbox = {
    id: id && id.trim() ? id : generateId(),
    savedAt: Date.now(),
    config: stripCustomFontBuffer(config),
    customFontName: customFontName ?? null,
    colors: [...colors],
  };
  if (typeof owner === 'string' && owner.trim()) {
    entry.owner = owner.trim();
  }
  return entry;
}

function canonicalConfigString(cfg: SerializableDeckboxConfig): string {
  const clean = stripCustomFontBuffer(cfg);
  return JSON.stringify({
    modelId: clean.modelId,
    caseColor: clean.caseColor,
    lidColor: clean.lidColor,
    claspColor: clean.claspColor,
    text: clean.text,
    textColor: clean.textColor,
    fontId: clean.fontId,
    fontSizeMm: clean.fontSizeMm,
    autoFitText: clean.autoFitText,
    symbols: clean.symbols.map((s) => ({
      code: s.code,
      badgeColor: s.badgeColor,
      iconColor: s.iconColor,
    })),
    symbolLayout: clean.symbolLayout,
    symbolDiameterMm: clean.symbolDiameterMm,
    symbolGapMm: clean.symbolGapMm,
    symbolSide: clean.symbolSide,
    singleLineText: Boolean(clean.singleLineText),
    flipLid180: Boolean(clean.flipLid180),
  });
}

/**
 * Returns `true` when two serializable deckbox configs are functionally identical.
 */
export function configsMatch(a: SerializableDeckboxConfig, b: SerializableDeckboxConfig): boolean {
  return canonicalConfigString(a) === canonicalConfigString(b);
}
