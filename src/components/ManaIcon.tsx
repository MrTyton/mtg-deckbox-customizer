import { MANA_SYMBOL_DEFS, getManaSymbolPreviewSvgPath } from '../data/mana-symbols';
import type { ManaCode } from '../engine';

interface ManaIconProps {
  code: ManaCode;
  badgeColor: string;
  iconColor: string;
  size?: number;
}

const pathCache = new Map<ManaCode, string>();

function iconPath(code: ManaCode): string {
  let d = pathCache.get(code);
  if (d === undefined) {
    d = getManaSymbolPreviewSvgPath(code);
    pathCache.set(code, d);
  }
  return d;
}

/** Mini mana pip rendered from the exact polygons that get imprinted onto the lid. */
export default function ManaIcon({ code, badgeColor, iconColor, size = 36 }: ManaIconProps) {
  return (
    <svg
      className="mana-icon"
      width={size}
      height={size}
      viewBox="-1.06 -1.06 2.12 2.12"
      role="img"
      aria-label={MANA_SYMBOL_DEFS[code]?.name ?? code}
    >
      <circle cx="0" cy="0" r="1" fill={badgeColor} stroke="rgba(255,255,255,0.18)" strokeWidth="0.03" />
      <path d={iconPath(code)} fill={iconColor} fillRule="evenodd" />
    </svg>
  );
}
