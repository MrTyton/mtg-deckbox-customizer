import type { Filament } from '../engine/mesh-types';
import filamentData from './filaments.json';

/** All in-stock Bambu Lab PLA filaments available for the deckbox colors. */
export const FILAMENTS: Filament[] = filamentData as Filament[];

export function normalizeHex(hex: string): string {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return `#${h.toUpperCase()}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = normalizeHex(hex).slice(1);
  const n = parseInt(h.padEnd(6, '0').slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** sRGB hex -> CIELAB (D65). */
export function hexToLab(hex: string): [number, number, number] {
  const [r8, g8, b8] = hexToRgb(hex);
  const r = srgbToLinear(r8), g = srgbToLinear(g8), b = srgbToLinear(b8);
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const LAB_CACHE = new Map<string, [number, number, number]>();
function labOf(hex: string): [number, number, number] {
  const key = normalizeHex(hex);
  let lab = LAB_CACHE.get(key);
  if (!lab) {
    lab = hexToLab(key);
    LAB_CACHE.set(key, lab);
  }
  return lab;
}

/** Perceptual (CIELAB ΔE76) distance between two hex colors. */
export function colorDistance(a: string, b: string): number {
  const la = labOf(a), lb = labOf(b);
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
}

/** Closest filament to `hex` by CIELAB distance. */
export function findNearestFilament(hex: string): Filament {
  let best = FILAMENTS[0];
  let bestD = Infinity;
  for (const f of FILAMENTS) {
    const d = colorDistance(hex, f.hex);
    if (d < bestD) {
      bestD = d;
      best = f;
    }
  }
  return best;
}

/** Exact (case-insensitive) hex match. If several filaments share the hex, the first is returned. */
export function findFilamentByHex(hex: string): Filament | undefined {
  const n = normalizeHex(hex);
  return FILAMENTS.find((f) => normalizeHex(f.hex) === n);
}

export function getFilamentById(id: string): Filament | undefined {
  return FILAMENTS.find((f) => f.id === id);
}
