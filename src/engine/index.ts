export * from './mesh-types';
export { imprintDeckbox, extractFlatFace, buildPaintLayers, normalizeHex } from './lid-imprinter';
export {
  exportGeometryOnly3MF,
  exportBatchGeometryOnly3MF,
  exportBatchBundle,
  exportColorRunsBundle,
  buildPrintPlateTransforms,
  buildAssembledTransforms,
} from './export-3mf';
export type {
  PlateItem,
  BatchExportEntry,
  BatchBundleOptions,
  ColorRunBundleInput,
  ColorRunsBundleOptions,
} from './export-3mf';
export { packColorRuns } from './color-packer';
export type { PackableBox, ColorRun } from './color-packer';
export { checkMeshWatertight } from './mesh-check';
export type { WatertightReport } from './mesh-check';
export {
  layoutLidArtwork,
  getContrastBorderColor,
  viewerToWorld,
  worldToViewer,
  computeSafeRect,
  computeSymbolCenters,
} from './vector-layout';
export type { LidArtworkLayout, PlacedSymbol, Rect, ManaSymbolGeometryMap } from './vector-layout';
