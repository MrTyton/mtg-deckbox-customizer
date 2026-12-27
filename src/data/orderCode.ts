import { deflateSync, inflateSync } from 'fflate';
import type { DeckboxConfig, DeckboxModelId, ManaCode, ManaSymbolSpec, SymbolLayout } from '../engine/mesh-types';
import { FILAMENTS, normalizeHex } from './filaments';
import { FONT_OPTIONS } from './fonts';
import { MANA_SYMBOL_DEFS } from './mana-symbols';
import { MODEL_META } from './models';
import type { SerializableDeckboxConfig } from './savedBoxes';

export interface DecodedOrderItem {
  owner: string;
  config: SerializableDeckboxConfig;
}

export interface DecodeOrderResult {
  items: DecodedOrderItem[];
  errors: string[];
}

const VALID_HEX_RE = /^#[0-9A-F]{6}$/;
const TOKEN_RE = /\b(SBXB?1):([A-Za-z0-9_-]+)\.([0-9a-fA-F]{4})\b/;

const MODEL_TO_SHORT: Record<DeckboxModelId, string> = {
  'snapbox-one': 'o',
  'snapbox-one-toploader': 'ot',
  'snapbox-one-none': 'on',
  'snapbox-pro-token': 'p',
  'snapbox-pro-toploader': 'pt',
  'snapbox-pro-none': 'pn',
};

const SHORT_TO_MODEL = new Map<string, DeckboxModelId>(
  (Object.entries(MODEL_TO_SHORT) as Array<[DeckboxModelId, string]>).map(([id, short]) => [short, id]),
);

const VALID_MODEL_IDS = new Set<DeckboxModelId>(MODEL_META.map((m) => m.id));
const VALID_FONT_IDS = new Set<string>(FONT_OPTIONS.map((f) => f.id));
const VALID_MANA_CODES = new Set<ManaCode>(['W', 'U', 'B', 'R', 'G', 'C']);

const LAYOUT_TO_SHORT: Record<SymbolLayout, string> = {
  row: 'r',
  'inverted-triangle': 'i',
  triangle: 't',
  column: 'c',
};

const SHORT_TO_LAYOUT: Record<string, SymbolLayout> = {
  r: 'row',
  i: 'inverted-triangle',
  t: 'triangle',
  c: 'column',
  row: 'row',
  'inverted-triangle': 'inverted-triangle',
  triangle: 'triangle',
  column: 'column',
};

const HEX_TO_FILAMENT_IDX = new Map<string, number>();
FILAMENTS.forEach((f, idx) => {
  const h = normalizeHex(f.hex);
  if (!HEX_TO_FILAMENT_IDX.has(h)) HEX_TO_FILAMENT_IDX.set(h, idx);
});

const FONT_TO_IDX = new Map<string, number>();
FONT_OPTIONS.forEach((f, idx) => FONT_TO_IDX.set(f.id, idx));

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

// Standard IEEE 802.3 CRC32 table
const CRC32_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[n] = c >>> 0;
}

function crc16Hex(bytes: Uint8Array): string {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  const crc32 = (c ^ 0xffffffff) >>> 0;
  return (crc32 & 0xffff).toString(16).padStart(4, '0');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64 + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

type CompactColor = number | string;
type CompactSymbol = [ManaCode] | [ManaCode, CompactColor] | [ManaCode, CompactColor, CompactColor];

interface CompactBoxPayload {
  m: string;
  c: CompactColor;
  l?: CompactColor;
  k: CompactColor;
  t: string;
  x?: CompactColor;
  f: number | string;
  s?: number;
  a?: 0;
  y: CompactSymbol[];
  p?: string;
  d?: number;
  g?: number;
  e?: 'r';
  n?: 1;
  u?: 1;
}

function encodeColor(hex: string): CompactColor {
  const norm = normalizeHex(hex);
  const idx = HEX_TO_FILAMENT_IDX.get(norm);
  if (idx !== undefined) return idx;
  return norm.slice(1);
}

function decodeColor(raw: unknown, fieldName: string): string {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw < FILAMENTS.length) {
    return normalizeHex(FILAMENTS[raw].hex);
  }
  if (typeof raw === 'string') {
    const candidate = raw.startsWith('#') ? raw.toUpperCase() : `#${raw.toUpperCase()}`;
    if (VALID_HEX_RE.test(candidate)) return candidate;
  }
  throw new Error(`Invalid color for "${fieldName}"`);
}

function packBox(config: DeckboxConfig | SerializableDeckboxConfig): CompactBoxPayload {
  const caseHex = normalizeHex(config.caseColor);
  const lidHex = normalizeHex(config.lidColor);
  const claspHex = normalizeHex(config.claspColor);
  const textHex = normalizeHex(config.textColor);

  const fontIdx = FONT_TO_IDX.get(config.fontId);
  const symbols: CompactSymbol[] = config.symbols.map((sym) => {
    const def = MANA_SYMBOL_DEFS[sym.code];
    const bHex = normalizeHex(sym.badgeColor);
    const iHex = normalizeHex(sym.iconColor);
    const defaultB = normalizeHex(def.defaultBadgeHex);
    const defaultI = normalizeHex(def.defaultIconHex);
    if (bHex === defaultB && iHex === defaultI) return [sym.code];
    if (iHex === defaultI) return [sym.code, encodeColor(bHex)];
    return [sym.code, encodeColor(bHex), encodeColor(iHex)];
  });

  const payload: CompactBoxPayload = {
    m: MODEL_TO_SHORT[config.modelId] ?? config.modelId,
    c: encodeColor(caseHex),
    k: encodeColor(claspHex),
    t: config.text,
    f: fontIdx !== undefined ? fontIdx : config.fontId,
    y: symbols,
  };

  if (lidHex !== caseHex) payload.l = encodeColor(lidHex);
  if (textHex !== claspHex) payload.x = encodeColor(textHex);
  if (config.fontSizeMm !== 12) payload.s = config.fontSizeMm;
  if (!config.autoFitText) payload.a = 0;
  if (config.symbolLayout !== 'inverted-triangle') payload.p = LAYOUT_TO_SHORT[config.symbolLayout];
  if (config.symbolDiameterMm !== 16) payload.d = config.symbolDiameterMm;
  if (config.symbolGapMm !== 1.5) payload.g = config.symbolGapMm;
  if (config.symbolSide === 'right') payload.e = 'r';
  if (config.singleLineText) payload.n = 1;
  if (config.flipLid180) payload.u = 1;

  return payload;
}

function unpackBox(raw: unknown): SerializableDeckboxConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Malformed box payload');
  }
  const o = raw as Record<string, unknown>;

  // Model ID
  let modelId: DeckboxModelId | undefined;
  if (typeof o.m === 'string') {
    modelId = SHORT_TO_MODEL.get(o.m) ?? (VALID_MODEL_IDS.has(o.m as DeckboxModelId) ? (o.m as DeckboxModelId) : undefined);
  }
  if (!modelId || !VALID_MODEL_IDS.has(modelId)) {
    throw new Error(`Unknown modelId "${String(o.m)}"`);
  }

  // Colors
  const caseColor = decodeColor(o.c, 'caseColor');
  const lidColor = o.l !== undefined ? decodeColor(o.l, 'lidColor') : caseColor;
  const claspColor = decodeColor(o.k, 'claspColor');
  const textColor = o.x !== undefined ? decodeColor(o.x, 'textColor') : claspColor;

  if (typeof o.t !== 'string') throw new Error('Invalid deck text');
  const text = o.t;

  // Font ID (gracefully fall back to FONT_OPTIONS[0].id if unknown)
  let fontId = FONT_OPTIONS[0].id;
  if (typeof o.f === 'number' && Number.isInteger(o.f) && o.f >= 0 && o.f < FONT_OPTIONS.length) {
    fontId = FONT_OPTIONS[o.f].id;
  } else if (typeof o.f === 'string' && VALID_FONT_IDS.has(o.f)) {
    fontId = o.f;
  }

  // Font size & autoFit
  const fontSizeMm = o.s !== undefined ? o.s : 12;
  if (typeof fontSizeMm !== 'number' || !Number.isFinite(fontSizeMm) || fontSizeMm <= 0) {
    throw new Error('Invalid fontSizeMm');
  }
  const autoFitText = o.a === undefined ? true : o.a !== 0 && o.a !== false;

  // Symbols
  if (!Array.isArray(o.y)) throw new Error('Invalid symbols array');
  const symbols: ManaSymbolSpec[] = o.y.map((entry, idx) => {
    if (!Array.isArray(entry) || entry.length < 1 || entry.length > 3) {
      throw new Error(`Invalid symbol at index ${idx}`);
    }
    const code = entry[0];
    if (typeof code !== 'string' || !VALID_MANA_CODES.has(code as ManaCode)) {
      throw new Error(`Invalid mana code "${String(code)}"`);
    }
    const mana = code as ManaCode;
    const def = MANA_SYMBOL_DEFS[mana];
    const badgeColor = entry.length >= 2 ? decodeColor(entry[1], `symbols[${idx}].badgeColor`) : normalizeHex(def.defaultBadgeHex);
    const iconColor = entry.length >= 3 ? decodeColor(entry[2], `symbols[${idx}].iconColor`) : normalizeHex(def.defaultIconHex);
    return { code: mana, badgeColor, iconColor };
  });

  // Layout
  const rawLayout = o.p !== undefined ? o.p : 'i';
  const symbolLayout = typeof rawLayout === 'string' ? SHORT_TO_LAYOUT[rawLayout] : undefined;
  if (!symbolLayout) throw new Error(`Invalid symbolLayout "${String(rawLayout)}"`);

  // Diameter & gap
  const symbolDiameterMm = o.d !== undefined ? o.d : 16;
  if (typeof symbolDiameterMm !== 'number' || !Number.isFinite(symbolDiameterMm) || symbolDiameterMm <= 0) {
    throw new Error('Invalid symbolDiameterMm');
  }
  const symbolGapMm = o.g !== undefined ? o.g : 1.5;
  if (typeof symbolGapMm !== 'number' || !Number.isFinite(symbolGapMm) || symbolGapMm < 0) {
    throw new Error('Invalid symbolGapMm');
  }

  // Side
  let symbolSide: 'left' | 'right' = 'left';
  if (o.e !== undefined) {
    if (o.e === 'r' || o.e === 'right') symbolSide = 'right';
    else if (o.e === 'l' || o.e === 'left') symbolSide = 'left';
    else throw new Error(`Invalid symbolSide "${String(o.e)}"`);
  }

  // Booleans
  const singleLineText = o.n === 1 || o.n === true;
  const flipLid180 = o.u === 1 || o.u === true;

  return {
    modelId,
    caseColor,
    lidColor,
    claspColor,
    text,
    textColor,
    fontId,
    fontSizeMm,
    autoFitText,
    symbols,
    symbolLayout,
    symbolDiameterMm,
    symbolGapMm,
    symbolSide,
    singleLineText,
    flipLid180,
  };
}

function encodeWithPrefix(prefix: 'SBX1' | 'SBXB1', payload: unknown): string {
  const jsonBytes = textEncoder.encode(JSON.stringify(payload));
  const compressed = deflateSync(jsonBytes, { level: 9 });
  const b64url = bytesToBase64Url(compressed);
  const crc = crc16Hex(textEncoder.encode(`${prefix}:${b64url}`));
  return `${prefix}:${b64url}.${crc}`;
}

/**
 * Encodes a single deckbox configuration into a compact checksummed `SBX1:...` share code.
 */
export function encodeBoxCode(config: DeckboxConfig | SerializableDeckboxConfig): string {
  return encodeWithPrefix('SBX1', packBox(config));
}

/**
 * Encodes one or more deckbox configurations into a share code (`SBX1:...` for 1 box, `SBXB1:...` for 2+).
 * Throws if `configs` is empty.
 */
export function encodeBatchCode(configs: Array<DeckboxConfig | SerializableDeckboxConfig>): string {
  if (configs.length === 0) {
    throw new Error('Cannot encode an empty batch of deckboxes');
  }
  if (configs.length === 1) {
    return encodeBoxCode(configs[0]);
  }
  return encodeWithPrefix(
    'SBXB1',
    configs.map((c) => packBox(c)),
  );
}

function extractOwner(prefixText: string, fallbackOwner: string): string {
  const trimmed = prefixText.trim();
  if (!trimmed) return fallbackOwner;
  // Strip trailing separator ':' or '|' (e.g. "Dan: " or "Order #104 | ")
  const cleaned = trimmed.replace(/\s*[:|]\s*$/, '').trim();
  return cleaned || fallbackOwner;
}

/**
 * Decodes one or more lines of share codes (`SBX1:...` or `SBXB1:...`),
 * optionally prefixed with an owner/order label separated by `:` or `|`.
 */
export function decodeOrderInput(rawText: string, defaultOwner?: string): DecodeOrderResult {
  const items: DecodedOrderItem[] = [];
  const errors: string[] = [];
  const fallbackOwner = defaultOwner?.trim() ?? '';

  const lines = rawText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i].trim();
    if (!line) continue;

    const match = TOKEN_RE.exec(line);
    if (!match) {
      errors.push(`Line ${lineNum}: no valid SBX1 or SBXB1 share code found`);
      continue;
    }

    const [fullToken, prefix, b64url, crcHex] = match;
    void fullToken;
    const beforeToken = line.slice(0, match.index);
    const owner = extractOwner(beforeToken, fallbackOwner);

    const expectedCrc = crc16Hex(textEncoder.encode(`${prefix}:${b64url}`));
    if (crcHex.toLowerCase() !== expectedCrc) {
      errors.push(`Line ${lineNum}: checksum mismatch (code is corrupted or truncated)`);
      continue;
    }

    try {
      const compressed = base64UrlToBytes(b64url);
      const inflated = inflateSync(compressed);
      const jsonText = textDecoder.decode(inflated);
      const parsed: unknown = JSON.parse(jsonText);

      if (prefix === 'SBX1') {
        items.push({ owner, config: unpackBox(parsed) });
      } else {
        if (!Array.isArray(parsed) || parsed.length === 0) {
          throw new Error('Batch code payload must be a non-empty array');
        }
        for (const entry of parsed) {
          items.push({ owner, config: unpackBox(entry) });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`Line ${lineNum}: failed to decode ${prefix} code (${msg})`);
    }
  }

  return { items, errors };
}
