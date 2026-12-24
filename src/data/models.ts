import type { DeckboxModelData, DeckboxModelId, IndexedMesh, SerializedDeckboxModel, SerializedMesh } from '../engine/mesh-types';

const BASE: string = ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL) ?? '/';
const modelUrl = (file: string) => `${BASE.endsWith('/') ? BASE : BASE + '/'}models/${file}`;

export const MODEL_META: Array<{ id: DeckboxModelId; name: string; description: string; url: string }> = [
  {
    id: 'snapbox-one',
    name: 'SnapBox One',
    description: 'SnapBox One – snap-latch deck box for a standard single-row deck.',
    url: modelUrl('snapbox-one.json'),
  },
  {
    id: 'snapbox-pro-token',
    name: 'SnapBox Pro Token',
    description: 'SnapBox Pro Token – deck box with token compartment (updated October profile).',
    url: modelUrl('snapbox-pro-token.json'),
  },
];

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
