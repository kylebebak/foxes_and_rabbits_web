import { f32, i32 } from "./alloc.ts";
import { Grid, type GridSnapshot } from "./grid.ts";

/** Nearest-neighbour search is exact within this many fine cells; beyond, representatives are used. */
const EXACT_RINGS = 4;

export interface NearestSnapshot {
  fine: GridSnapshot;
  rep: GridSnapshot;
  repX: Float32Array;
  repY: Float32Array;
  repIndex: Int32Array;
}

/**
 * Two-level nearest-agent index on the torus:
 * - a fine grid (small cells, split further where crowded), searched exactly for a few rings;
 * - if nothing is that close, one representative agent per occupied fine cell, on a coarse grid.
 *   A far target only needs to be roughly nearest, since all it sets is the direction of a weak force.
 */
export class NearestIndex {
  fine: Grid;
  rep: Grid;
  repX: Float32Array;
  repY: Float32Array;
  repIndex: Int32Array;
  nearestIndex = -1;

  constructor(capacity: number) {
    this.fine = new Grid(capacity);
    this.rep = new Grid(capacity);
    this.repX = f32(capacity);
    this.repY = f32(capacity);
    this.repIndex = i32(capacity);
  }

  build(xs: Float32Array, ys: Float32Array, count: number, worldW: number, worldH: number, cellPx: number): void {
    const fine = this.fine;
    fine.build(xs, ys, count, worldW, worldH, cellPx);
    const cellCount = fine.cols * fine.rows;
    let n = 0;
    for (let c = 0; c < cellCount; c++) {
      const start = fine.cellStart[c];
      if (fine.cellStart[c + 1] === start) continue;
      const i = fine.items[start];
      this.repX[n] = xs[i];
      this.repY[n] = ys[i];
      this.repIndex[n] = i;
      n++;
    }
    const repCellPx = Math.max(cellPx * (2 * EXACT_RINGS + 1), Math.sqrt((2 * worldW * worldH) / Math.max(1, n)));
    this.rep.build(this.repX, this.repY, n, worldW, worldH, repCellPx);
    fine.subdivide(xs, ys);
  }

  /**
   * Sets and returns nearestIndex: the nearest agent to (x, y), or -1 if there are none. Exact within
   * EXACT_RINGS fine cells, otherwise the nearest representative.
   */
  find(xs: Float32Array, ys: Float32Array, x: number, y: number): number {
    const fine = this.fine;
    // In a crowd the query point's own cell has someone in it, and that already bounds the search.
    const own = fine.cellY(y) * fine.cols + fine.cellX(x);
    if (fine.cellStart[own + 1] > fine.cellStart[own]) {
      fine.findNearest(xs, ys, x, y);
      return (this.nearestIndex = fine.nearestIndex);
    }
    // Otherwise the nearest representative bounds the true nearest distance.
    const rep = this.rep;
    rep.findNearest(this.repX, this.repY, x, y);
    if (rep.nearestIndex < 0) return (this.nearestIndex = -1);
    const repNearest = this.repIndex[rep.nearestIndex];
    const rings = Math.ceil(Math.sqrt(rep.nearestDistSq) / Math.min(fine.cellW, fine.cellH));
    if (rings > EXACT_RINGS) return (this.nearestIndex = repNearest);
    fine.findNearest(xs, ys, x, y, rings, rep.nearestDistSq);
    return (this.nearestIndex = fine.nearestIndex >= 0 ? fine.nearestIndex : repNearest);
  }

  snapshot(): NearestSnapshot {
    return { fine: this.fine.snapshot(), rep: this.rep.snapshot(), repX: this.repX, repY: this.repY, repIndex: this.repIndex };
  }

  /** Points this index (e.g. a worker's local instance) at another index's shared state. */
  attach(s: NearestSnapshot): void {
    this.fine.attach(s.fine);
    this.rep.attach(s.rep);
    this.repX = s.repX;
    this.repY = s.repY;
    this.repIndex = s.repIndex;
  }
}
