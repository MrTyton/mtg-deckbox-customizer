export interface IndexedMesh {
  /** Flat array of vertex coordinates: [x0, y0, z0, x1, y1, z1, ...] */
  vertices: Float32Array;
  /** Flat array of triangle vertex indices: [a0, b0, c0, a1, b1, c1, ...] */
  triangles: Uint32Array;
  /** Optional per-triangle palette index into colorPalette */
  triangleColors?: Uint16Array;
}

export type BoxSeries = 'one' | 'pro';
export type CaseSlotType = 'gamegenic' | 'toploader' | 'none';

export type DeckboxModelId =
  | 'snapbox-one'
  | 'snapbox-one-toploader'
  | 'snapbox-one-none'
  | 'snapbox-pro-token'
  | 'snapbox-pro-toploader'
  | 'snapbox-pro-none';

export interface LidFaceBounds {
  /** Z plane of the flat outer top face of the lid (mm, local model coords) */
  z: number;
  /** Bounding box of the flat outer face */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Outward normal Z component (expected -1 for both SnapBox models) */
  normalZ: number;
}

export interface DeckboxModelData {
  id: DeckboxModelId;
  name: string;
  description: string;
  base: IndexedMesh;
  lid: IndexedMesh;
  latch: IndexedMesh;
  lidFace: LidFaceBounds;
}

export interface SerializedMesh {
  vertices: number[];
  triangles: number[];
}

export interface SerializedDeckboxModel {
  id: DeckboxModelId;
  name: string;
  description: string;
  base: SerializedMesh;
  lid: SerializedMesh;
  latch: SerializedMesh;
  lidFace: LidFaceBounds;
}

export interface Filament {
  id: string;
  name: string;
  material: string;
  brand: string;
  hex: string;
}

export type ManaCode = 'W' | 'U' | 'B' | 'R' | 'G' | 'C';

export interface ManaSymbolSpec {
  code: ManaCode;
  badgeColor: string;
  iconColor: string;
}

export type SymbolLayout = 'row' | 'inverted-triangle' | 'triangle' | 'column';

export interface DeckboxConfig {
  modelId: DeckboxModelId;
  caseColor: string;
  lidColor: string;
  claspColor: string;
  text: string;
  textColor: string;
  fontId: string;
  customFontBuffer?: ArrayBuffer;
  fontSizeMm: number;
  autoFitText: boolean;
  singleLineText: boolean;
  flipLid180: boolean;
  symbols: ManaSymbolSpec[];
  symbolLayout: SymbolLayout;
  symbolDiameterMm: number;
  symbolGapMm: number;
  symbolSide: 'left' | 'right';
}

export interface PaintedDeckboxResult {
  modelId: DeckboxModelId;
  base: IndexedMesh;
  lid: IndexedMesh;
  latch: IndexedMesh;
  /** Deduplicated list of uppercase #RRGGBB hex colors indexed by triangleColors */
  palette: string[];
  stats: {
    baseTriangles: number;
    lidOriginalTriangles: number;
    lidPaintedTriangles: number;
    latchTriangles: number;
    uniqueColors: number;
    warnings: string[];
  };
}

export type ColorRing = Array<[number, number]>;
export type ColorPolygon = ColorRing[];
export type ColorMultiPolygon = ColorPolygon[];

export interface ColorLayer {
  color: string;
  polygons: ColorMultiPolygon;
}
