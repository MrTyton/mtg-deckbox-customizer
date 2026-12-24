#!/usr/bin/env node
// Verifies every font in public/fonts: magic bytes, static (no fvar), parseable, non-empty outlines.
// Usage: node scripts/verify-fonts.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import opentype from 'opentype.js';

const DIR = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'public', 'fonts');
const TEXT = 'Urza, Chief Artificer';
let bad = 0;
for (const f of readdirSync(DIR).filter((n) => /\.(ttf|otf)$/i.test(n)).sort()) {
  const buf = readFileSync(join(DIR, f));
  const magic = buf.subarray(0, 4).toString('hex').toUpperCase();
  let status = 'OK';
  let info = '';
  try {
    const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const cmds = font.getPath(TEXT, 0, 0, 20).commands.length;
    const fvar = !!font.tables.fvar;
    const magicOk = magic === '00010000' || magic === '4F54544F';
    if (fvar || cmds === 0 || !magicOk) status = 'BAD';
    info = `fvar=${fvar} cmds=${cmds} glyphs=${font.glyphs.length} name="${font.names.fullName?.en}"`;
  } catch (e) {
    status = 'BAD';
    info = String(e);
  }
  if (status !== 'OK') bad++;
  console.log(`${status} ${f.padEnd(30)} magic=${magic} size=${buf.length} ${info}`);
}
if (bad) { console.error(`${bad} bad font(s)`); process.exit(1); }
