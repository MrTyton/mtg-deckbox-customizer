import * as opentype from 'opentype.js';

export interface FontOption {
  id: string;
  name: string;
  url: string;
  category: string;
}

const BASE: string = ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL) ?? '/';
const fontUrl = (file: string) => `${BASE.endsWith('/') ? BASE : BASE + '/'}fonts/${file}`;

/**
 * Static (non-variable) TTFs bundled in public/fonts, grouped by category (order preserved).
 * See public/fonts/LICENSES.txt. SeeleTwo is intentionally NOT bundled (its license forbids redistribution);
 * users can load it with the Upload Font button.
 */
export const FONT_OPTIONS: FontOption[] = [
  { id: 'beleren-bold', name: 'Beleren Bold', url: fontUrl('Beleren2016-Bold.ttf'), category: 'MTG & Fantasy' },
  { id: 'cinzel-bold', name: 'Cinzel Bold', url: fontUrl('Cinzel-Bold.ttf'), category: 'MTG & Fantasy' },
  { id: 'cinzel-decorative-bold', name: 'Cinzel Decorative Bold', url: fontUrl('CinzelDecorative-Bold.ttf'), category: 'MTG & Fantasy' },
  { id: 'pirata-one', name: 'Pirata One', url: fontUrl('PirataOne-Regular.ttf'), category: 'MTG & Fantasy' },
  { id: 'uncial-antiqua', name: 'Uncial Antiqua', url: fontUrl('UncialAntiqua-Regular.ttf'), category: 'MTG & Fantasy' },
  { id: 'medievalsharp', name: 'MedievalSharp', url: fontUrl('MedievalSharp-Regular.ttf'), category: 'MTG & Fantasy' },
  { id: 'almendra-display', name: 'Almendra Display', url: fontUrl('AlmendraDisplay-Regular.ttf'), category: 'MTG & Fantasy' },
  { id: 'im-fell-english-sc', name: 'IM Fell English SC', url: fontUrl('IMFellEnglishSC-Regular.ttf'), category: 'MTG & Fantasy' },
  { id: 'metamorphous', name: 'Metamorphous', url: fontUrl('Metamorphous-Regular.ttf'), category: 'MTG & Fantasy' },
  { id: 'macondo-swash-caps', name: 'Macondo Swash Caps', url: fontUrl('MacondoSwashCaps-Regular.ttf'), category: 'MTG & Fantasy' },
  { id: 'orbitron-bold', name: 'Orbitron Bold', url: fontUrl('Orbitron-Bold.ttf'), category: 'Sci-Fi & Movie' },
  { id: 'audiowide', name: 'Audiowide', url: fontUrl('Audiowide-Regular.ttf'), category: 'Sci-Fi & Movie' },
  { id: 'bangers', name: 'Bangers', url: fontUrl('Bangers-Regular.ttf'), category: 'Sci-Fi & Movie' },
  { id: 'black-ops-one', name: 'Black Ops One', url: fontUrl('BlackOpsOne-Regular.ttf'), category: 'Sci-Fi & Movie' },
  { id: 'russo-one', name: 'Russo One', url: fontUrl('RussoOne-Regular.ttf'), category: 'Sci-Fi & Movie' },
  { id: 'bungee', name: 'Bungee', url: fontUrl('Bungee-Regular.ttf'), category: 'Sci-Fi & Movie' },
  { id: 'chakra-petch-bold', name: 'Chakra Petch Bold', url: fontUrl('ChakraPetch-Bold.ttf'), category: 'Sci-Fi & Movie' },
  { id: 'press-start-2p', name: 'Press Start 2P', url: fontUrl('PressStart2P-Regular.ttf'), category: 'Sci-Fi & Movie' },
  { id: 'unifraktur-maguntia', name: 'UnifrakturMaguntia', url: fontUrl('UnifrakturMaguntia-Book.ttf'), category: 'Gothic & Horror' },
  { id: 'metal-mania', name: 'Metal Mania', url: fontUrl('MetalMania-Regular.ttf'), category: 'Gothic & Horror' },
  { id: 'creepster', name: 'Creepster', url: fontUrl('Creepster-Regular.ttf'), category: 'Gothic & Horror' },
  { id: 'nosifer', name: 'Nosifer', url: fontUrl('Nosifer-Regular.ttf'), category: 'Gothic & Horror' },
  { id: 'eater', name: 'Eater', url: fontUrl('Eater-Regular.ttf'), category: 'Gothic & Horror' },
  { id: 'trade-winds', name: 'Trade Winds', url: fontUrl('TradeWinds-Regular.ttf'), category: 'Gothic & Horror' },
  { id: 'oswald-bold', name: 'Oswald Bold', url: fontUrl('Oswald-Bold.ttf'), category: 'Display & Classic' },
  { id: 'rye', name: 'Rye', url: fontUrl('Rye-Regular.ttf'), category: 'Display & Classic' },
  { id: 'abril-fatface', name: 'Abril Fatface', url: fontUrl('AbrilFatface-Regular.ttf'), category: 'Display & Classic' },
  { id: 'montserrat-bold', name: 'Montserrat Bold', url: fontUrl('Montserrat-Bold.ttf'), category: 'Display & Classic' },
  { id: 'courier-prime-bold', name: 'Courier Prime Bold', url: fontUrl('CourierPrime-Bold.ttf'), category: 'Display & Classic' },
  { id: 'special-elite', name: 'Special Elite', url: fontUrl('SpecialElite-Regular.ttf'), category: 'Display & Classic' },
];

const fontCache = new Map<string, Promise<opentype.Font>>();

/** Parse any TTF/OTF/WOFF buffer into an opentype.js Font. */
export function parseFontBuffer(buffer: ArrayBuffer): opentype.Font {
  return opentype.parse(buffer);
}

/**
 * Load a font by id. If `customBuffer` is given it is parsed directly (uploaded font);
 * otherwise the bundled font is fetched (and cached).
 */
export function loadFont(fontId: string, customBuffer?: ArrayBuffer): Promise<opentype.Font> {
  if (customBuffer) {
    try {
      return Promise.resolve(opentype.parse(customBuffer));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  const opt = FONT_OPTIONS.find((f) => f.id === fontId) ?? FONT_OPTIONS[0];
  let p = fontCache.get(opt.id);
  if (!p) {
    p = fetch(opt.url)
      .then((r) => {
        if (!r.ok) throw new Error(`Failed to load font ${opt.name}: HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((buf) => opentype.parse(buf));
    p.catch(() => fontCache.delete(opt.id));
    fontCache.set(opt.id, p);
  }
  return p;
}

