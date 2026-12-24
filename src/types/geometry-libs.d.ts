declare module 'polygon-clipping' {
  export type Pair = [number, number];
  export type Ring = Pair[];
  export type Polygon = Ring[];
  export type MultiPolygon = Polygon[];
  export type Geom = Polygon | MultiPolygon;

  const polygonClipping: {
    union(geom: Geom, ...geoms: Geom[]): MultiPolygon;
    intersection(geom: Geom, ...geoms: Geom[]): MultiPolygon;
    xor(geom: Geom, ...geoms: Geom[]): MultiPolygon;
    difference(subject: Geom, ...clips: Geom[]): MultiPolygon;
  };

  export default polygonClipping;
}

declare module '@kninnug/constrainautor' {
  import type Delaunator from 'delaunator';

  export default class Constrainautor {
    del: Delaunator<ArrayLike<number>>;
    constructor(del: Delaunator<ArrayLike<number>>, edges?: ArrayLike<[number, number]>);
    constrainOne(p1: number, p2: number): number;
    constrainAll(edges: ArrayLike<[number, number]>): this;
  }
}
