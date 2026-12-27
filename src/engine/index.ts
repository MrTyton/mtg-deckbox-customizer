export * from './mesh-types';
export { imprintDeckbox, extractFlatFace, buildPaintLayers, normalizeHex } from './lid-imprinter';
export {
  exportGeometryOnly3MF,
  exportBatchGeometryOnly3MF,
  exportBatchBundle,
  buildPrintPlateTransforms,
  buildAssembledTransforms,
} from './export-3mf';
export type { PlateItem, BatchExportEntry, BatchBundleOptions } from './export-3mf';
export { checkMeshWatertight } from './mesh-check';
export type { WatertightReport } from './mesh-check';
export {
  layoutLidArtwork,
  viewerToWorld,
  worldToViewer,
  computeSafeRect,
  computeSymbolCenters,
} from './vector-layout';
export type { LidArtworkLayout, PlacedSymbol, Rect, ManaSymbolGeometryMap } from './vector-layout';
