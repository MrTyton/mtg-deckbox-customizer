import type { BoxSeries, CaseSlotType, DeckboxModelData, DeckboxModelId, IndexedMesh, SerializedDeckboxModel, SerializedMesh } from '../engine/mesh-types';

const BASE: string = ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL) ?? '/';
const modelUrl = (file: string) => `${BASE.endsWith('/') ? BASE : BASE + '/'}models/${file}`;

export interface ModelMeta {
  id: DeckboxModelId;
  series: BoxSeries;
  caseSlot: CaseSlotType;
  name: string;
  /** e.g. "One · Gamegenic" */
  shortLabel: string;
  description: string;
  url: string;
}

export const MODEL_META: ModelMeta[] = [
  {
    id: 'snapbox-one',
    series: 'one',
    caseSlot: 'gamegenic',
    name: 'SnapBox One · Gamegenic',
    shortLabel: 'One · Gamegenic',
    description: 'SnapBox One – snap-latch deck box for a standard single-row deck, Gamegenic commander case slot.',
    url: modelUrl('snapbox-one.json'),
  },
  {
    id: 'snapbox-one-toploader',
    series: 'one',
    caseSlot: 'toploader',
    name: 'SnapBox One · Toploader',
    shortLabel: 'One · Toploader',
    description: 'SnapBox One with a toploader commander case slot.',
    url: modelUrl('snapbox-one-toploader.json'),
  },
  {
    id: 'snapbox-one-none',
    series: 'one',
    caseSlot: 'none',
    name: 'SnapBox One · No case',
    shortLabel: 'One · None',
    description: 'SnapBox One without a commander case slot.',
    url: modelUrl('snapbox-one-none.json'),
  },
  {
    id: 'snapbox-pro-token',
    series: 'pro',
    caseSlot: 'gamegenic',
    name: 'SnapBox Pro · Gamegenic',
    shortLabel: 'Pro · Gamegenic',
    description: 'SnapBox Pro Token – deck box with token compartment (updated October profile), Gamegenic commander case slot.',
    url: modelUrl('snapbox-pro-token.json'),
  },
  {
    id: 'snapbox-pro-toploader',
    series: 'pro',
    caseSlot: 'toploader',
    name: 'SnapBox Pro · Toploader',
    shortLabel: 'Pro · Toploader',
    description: 'SnapBox Pro with a toploader commander case slot.',
    url: modelUrl('snapbox-pro-toploader.json'),
  },
  {
    id: 'snapbox-pro-none',
    series: 'pro',
    caseSlot: 'none',
    name: 'SnapBox Pro · No case',
    shortLabel: 'Pro · None',
    description: 'SnapBox Pro without a commander case slot.',
    url: modelUrl('snapbox-pro-none.json'),
  },
];

/** Model id for a box series + commander-case slot combination. */
export function resolveModelId(series: BoxSeries, caseSlot: CaseSlotType): DeckboxModelId {
  const m = MODEL_META.find((x) => x.series === series && x.caseSlot === caseSlot);
  if (!m) throw new Error(`No model for ${series}/${caseSlot}`);
  return m.id;
}

export function getModelMeta(id: DeckboxModelId): ModelMeta {
  const m = MODEL_META.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown deckbox model: ${id}`);
  return m;
}

function toIndexedMesh(m: SerializedMesh): IndexedMesh {
  return { vertices: Float32Array.from(m.vertices), triangles: Uint32Array.from(m.triangles) };
}

/** Convert the JSON payload into typed-array meshes. Pure, usable in Node tests. */
export function deserializeModel(s: SerializedDeckboxModel): DeckboxModelData {
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    base: toIndexedMesh(s.base),
    lid: toIndexedMesh(s.lid),
    latch: toIndexedMesh(s.latch),
    lidFace: { ...s.lidFace },
  };
}

const modelCache = new Map<DeckboxModelId, Promise<DeckboxModelData>>();

export function loadDeckboxModel(id: DeckboxModelId): Promise<DeckboxModelData> {
  const meta = MODEL_META.find((m) => m.id === id);
  if (!meta) return Promise.reject(new Error(`Unknown deckbox model: ${id}`));
  let p = modelCache.get(id);
  if (!p) {
    p = fetch(meta.url)
      .then((r) => {
        if (!r.ok) throw new Error(`Failed to load model ${meta.name}: HTTP ${r.status}`);
        return r.json() as Promise<SerializedDeckboxModel>;
      })
      .then(deserializeModel);
    p.catch(() => modelCache.delete(id));
    modelCache.set(id, p);
  }
  // Return a fresh shallow copy so callers can't mutate the cached typed arrays by accident.
  return p.then((d) => ({
    ...d,
    base: { ...d.base },
    lid: { ...d.lid },
    latch: { ...d.latch },
    lidFace: { ...d.lidFace },
  }));
}

