import type { ManaCode, SymbolLayout } from '../engine/mesh-types';

export interface ColorIdentityPreset {
  id: string;
  name: string;
  group: 'Mono' | 'Guild' | 'Shard' | 'Wedge' | 'Five Color';
  codes: ManaCode[];
  defaultLayout: SymbolLayout;
}

type Group = ColorIdentityPreset['group'];

function p(group: Group, name: string, codes: string, defaultLayout: SymbolLayout): ColorIdentityPreset {
  return {
    id: `${group.toLowerCase().replace(/\s+/g, '-')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name,
    group,
    codes: codes.split('') as ManaCode[],
    defaultLayout,
  };
}

export const COLOR_IDENTITY_PRESETS: ColorIdentityPreset[] = [
  // Mono
  p('Mono', 'White', 'W', 'row'),
  p('Mono', 'Blue', 'U', 'row'),
  p('Mono', 'Black', 'B', 'row'),
  p('Mono', 'Red', 'R', 'row'),
  p('Mono', 'Green', 'G', 'row'),
  p('Mono', 'Colorless', 'C', 'row'),
  // Guilds
  p('Guild', 'Azorius', 'WU', 'row'),
  p('Guild', 'Dimir', 'UB', 'row'),
  p('Guild', 'Rakdos', 'BR', 'row'),
  p('Guild', 'Gruul', 'RG', 'row'),
  p('Guild', 'Selesnya', 'GW', 'row'),
  p('Guild', 'Orzhov', 'WB', 'row'),
  p('Guild', 'Izzet', 'UR', 'row'),
  p('Guild', 'Golgari', 'BG', 'row'),
  p('Guild', 'Boros', 'RW', 'row'),
  p('Guild', 'Simic', 'GU', 'row'),
  // Shards
  p('Shard', 'Bant', 'GWU', 'inverted-triangle'),
  p('Shard', 'Esper', 'WUB', 'inverted-triangle'),
  p('Shard', 'Grixis', 'UBR', 'inverted-triangle'),
  p('Shard', 'Jund', 'BRG', 'inverted-triangle'),
  p('Shard', 'Naya', 'RGW', 'inverted-triangle'),
  // Wedges
  p('Wedge', 'Abzan', 'WBG', 'inverted-triangle'),
  p('Wedge', 'Jeskai', 'URW', 'inverted-triangle'),
  p('Wedge', 'Sultai', 'BGU', 'inverted-triangle'),
  p('Wedge', 'Mardu', 'RWB', 'inverted-triangle'),
  p('Wedge', 'Temur', 'GUR', 'inverted-triangle'),
  // Five color
  p('Five Color', 'WUBRG', 'WUBRG', 'row'),
];

export function getPresetById(id: string): ColorIdentityPreset | undefined {
  return COLOR_IDENTITY_PRESETS.find((x) => x.id === id);
}
