import { i32 } from "./alloc.ts";

export interface GridSnapshot {
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  cellStart: Int32Array;
  items: Int32Array;
}

/**
 * Uniform spatial hash on a torus, rebuilt each step by counting sort (O(n), no allocation once warm).
 * Agents in cell c are items[cellStart[c] .. cellStart[c+1]).
 */
export class Grid {
  cols = 1;
  rows = 1;
  cellW = 1;
  cellH = 1;
  cellStart: Int32Array = i32(2);
  cursor: Int32Array = i32(1);
  items: Int32Array;
  cellOf: Int32Array;
  /** Output of cellsAround(). */
  cellList: Int32Array = i32(64);
  cellListCount = 0;

  constructor(capacity: number) {
    this.items = i32(capacity);
    this.cellOf = i32(capacity);
  }

  build(xs: Float32Array, ys: Float32Array, count: number, worldW: number, worldH: number, minCellPx: number): void {
    const cols = Math.max(1, Math.floor(worldW / minCellPx));
    const rows = Math.max(1, Math.floor(worldH / minCellPx));
    this.cols = cols;
    this.rows = rows;
    this.cellW = worldW / cols;
    this.cellH = worldH / rows;
    const cellCount = cols * rows;
    if (this.cellStart.length < cellCount + 1) {
      this.cellStart = i32(cellCount + 1);
      this.cursor = i32(cellCount);
    }
    const cellStart = this.cellStart;
    const cellOf = this.cellOf;
    const items = this.items;
    const cursor = this.cursor;
    cellStart.fill(0, 0, cellCount + 1);
    const invW = 1 / this.cellW;
    const invH = 1 / this.cellH;
    for (let i = 0; i < count; i++) {
      let cx = (xs[i] * invW) | 0;
      let cy = (ys[i] * invH) | 0;
      if (cx < 0) cx = 0;
      else if (cx >= cols) cx = cols - 1;
      if (cy < 0) cy = 0;
      else if (cy >= rows) cy = rows - 1;
      const c = cy * cols + cx;
      cellOf[i] = c;
      cellStart[c + 1]++;
    }
    for (let c = 0; c < cellCount; c++) {
      cellStart[c + 1] += cellStart[c];
      cursor[c] = cellStart[c];
    }
    for (let i = 0; i < count; i++) items[cursor[cellOf[i]]++] = i;
  }

  /** The read-only state other threads need to query this grid. Arrays are shared, not copied. */
  snapshot(): GridSnapshot {
    return { cols: this.cols, rows: this.rows, cellW: this.cellW, cellH: this.cellH, cellStart: this.cellStart, items: this.items };
  }

  /** Points this grid (e.g. a worker's local instance) at another grid's shared state. */
  attach(s: GridSnapshot): void {
    this.cols = s.cols;
    this.rows = s.rows;
    this.cellW = s.cellW;
    this.cellH = s.cellH;
    this.cellStart = s.cellStart;
    this.items = s.items;
  }

  /** After the agents were permuted by `items` (Agents.reorder), agent k sits at slot k. */
  markReordered(count: number): void {
    const items = this.items;
    for (let k = 0; k < count; k++) items[k] = k;
  }

  cellX(x: number): number {
    const cx = (x / this.cellW) | 0;
    return cx < 0 ? 0 : cx >= this.cols ? this.cols - 1 : cx;
  }

  cellY(y: number): number {
    const cy = (y / this.cellH) | 0;
    return cy < 0 ? 0 : cy >= this.rows ? this.rows - 1 : cy;
  }

  /**
   * Fills cellList with the distinct cells (torus-wrapped) that may contain points within radiusPx
   * of (x, y). The agent's own cell is always first.
   */
  cellsAround(x: number, y: number, radiusPx: number): number {
    const cols = this.cols;
    const rows = this.rows;
    const cx = this.cellX(x);
    const cy = this.cellY(y);
    // Clamp ranges so no cell is visited twice when the ring wraps around the torus.
    const rx = Math.min(Math.ceil(radiusPx / this.cellW), (cols - 1) >> 1);
    const rxHi = Math.min(Math.ceil(radiusPx / this.cellW), cols >> 1);
    const ry = Math.min(Math.ceil(radiusPx / this.cellH), (rows - 1) >> 1);
    const ryHi = Math.min(Math.ceil(radiusPx / this.cellH), rows >> 1);
    const needed = (rx + rxHi + 1) * (ry + ryHi + 1);
    if (this.cellList.length < needed) this.cellList = i32(needed * 2);
    const list = this.cellList;
    let n = 0;
    list[n++] = cy * cols + cx;
    for (let dy = -ry; dy <= ryHi; dy++) {
      let yy = cy + dy;
      if (yy < 0) yy += rows;
      else if (yy >= rows) yy -= rows;
      for (let dx = -rx; dx <= rxHi; dx++) {
        if (dx === 0 && dy === 0) continue;
        let xx = cx + dx;
        if (xx < 0) xx += cols;
        else if (xx >= cols) xx -= cols;
        list[n++] = yy * cols + xx;
      }
    }
    this.cellListCount = n;
    return n;
  }

  nearestIndex = -1;
  nearestDistSq = Infinity;

  /**
   * Nearest agent to (x, y) on the torus, by expanding ring search. Sets nearestIndex (-1 if none)
   * and nearestDistSq. With maxRing, gives up after that many rings: the result is then exact only
   * within maxRing cells, and -1 if nothing is that close.
   */
  findNearest(xs: Float32Array, ys: Float32Array, x: number, y: number, worldW: number, worldH: number, maxRing = Infinity): void {
    const cols = this.cols;
    const rows = this.rows;
    const cx = this.cellX(x);
    const cy = this.cellY(y);
    const halfW = worldW * 0.5;
    const halfH = worldH * 0.5;
    const loX = (cols - 1) >> 1;
    const hiX = cols >> 1;
    const loY = (rows - 1) >> 1;
    const hiY = rows >> 1;
    const lastRing = Math.min(maxRing, Math.max(hiX, hiY));
    const cellMin = Math.min(this.cellW, this.cellH);
    const cellStart = this.cellStart;
    const items = this.items;
    let best = -1;
    let bestD2 = Infinity;
    for (let r = 0; r <= lastRing; r++) {
      for (let dy = -r; dy <= r; dy++) {
        if (dy < -loY || dy > hiY) continue;
        const edgeRow = dy === -r || dy === r;
        let yy = cy + dy;
        if (yy < 0) yy += rows;
        else if (yy >= rows) yy -= rows;
        for (let dx = -r; dx <= r; dx += edgeRow ? 1 : 2 * r) {
          if (dx >= -loX && dx <= hiX) {
            let xx = cx + dx;
            if (xx < 0) xx += cols;
            else if (xx >= cols) xx -= cols;
            const c = yy * cols + xx;
            for (let k = cellStart[c], end = cellStart[c + 1]; k < end; k++) {
              const j = items[k];
              let ddx = xs[j] - x;
              let ddy = ys[j] - y;
              if (ddx > halfW) ddx -= worldW;
              else if (ddx < -halfW) ddx += worldW;
              if (ddy > halfH) ddy -= worldH;
              else if (ddy < -halfH) ddy += worldH;
              const d2 = ddx * ddx + ddy * ddy;
              if (d2 < bestD2) {
                bestD2 = d2;
                best = j;
              }
            }
          }
          if (r === 0) break;
        }
      }
      // Every unvisited cell is at least r cells away from the query point's cell.
      if (best >= 0 && bestD2 <= r * cellMin * (r * cellMin)) break;
    }
    this.nearestIndex = best;
    this.nearestDistSq = bestD2;
  }
}
