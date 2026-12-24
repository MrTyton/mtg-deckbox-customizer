import type { IndexedMesh } from './mesh-types';

export interface WatertightReport {
  watertight: boolean;
  boundaryEdges: number;
  nonManifoldEdges: number;
  inconsistentWindingEdges: number;
  components: number;
}

/**
 * Index-based topology check. An edge is:
 *  - boundary if used by exactly 1 triangle
 *  - non-manifold if used by > 2 triangles
 *  - inconsistent winding if used by 2 triangles in the SAME direction
 * `components` counts connected components (via shared vertices) of used vertices.
 */
export function checkMeshWatertight(mesh: IndexedMesh): WatertightReport {
  const t = mesh.triangles;
  const nTri = t.length / 3;
  const nV = mesh.vertices.length / 3;
  const edges = new Map<number, { count: number; fwd: number; bwd: number }>();
  const BIG = 4294967296;
  const parent = new Int32Array(nV).map((_, i) => i);
  const used = new Uint8Array(nV);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let i = 0; i < nTri; i++) {
    const a = t[i * 3];
    const b = t[i * 3 + 1];
    const c = t[i * 3 + 2];
    used[a] = used[b] = used[c] = 1;
    union(a, b);
    union(b, c);
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const lo = Math.min(p, q);
      const hi = Math.max(p, q);
      const k = lo * BIG + hi;
      let e = edges.get(k);
      if (!e) {
        e = { count: 0, fwd: 0, bwd: 0 };
        edges.set(k, e);
      }
      e.count++;
      if (p === lo) e.fwd++;
      else e.bwd++;
    }
  }
  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  let inconsistentWindingEdges = 0;
  for (const e of edges.values()) {
    if (e.count === 1) boundaryEdges++;
    else if (e.count > 2) nonManifoldEdges++;
    else if (e.fwd !== 1 || e.bwd !== 1) inconsistentWindingEdges++;
  }
  const roots = new Set<number>();
  for (let i = 0; i < nV; i++) if (used[i]) roots.add(find(i));
  const components = roots.size;
  return {
    watertight: nTri > 0 && boundaryEdges === 0 && nonManifoldEdges === 0 && inconsistentWindingEdges === 0,
    boundaryEdges,
    nonManifoldEdges,
    inconsistentWindingEdges,
    components,
  };
}
