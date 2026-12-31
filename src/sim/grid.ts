import { i32 } from "./alloc.ts";

/** subdivide() splits cells holding more agents than this... */
const DENSE_CELL_COUNT = 32;
/** ...into k x k sub-cells of about this many agents each, */
const AGENTS_PER_SUBCELL = 4;
/** with k at most this. */
const MAX_SUBDIVISION = 32;
/** Smaller grids aren't split: scanDenseCell assumes that a cell is only near the query point one way round the torus. */
const MIN_CELLS_TO_SUBDIVIDE = 12;

export interface GridSnapshot {
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  cellStart: Int32Array;
  items: Int32Array;
  subdivided: boolean;
  subK: Int32Array;
  subOffset: Int32Array;
  subStart: Int32Array;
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

  /**
   * Sub-cells of crowded cells, set by subdivide(). Cell c is split into subK[c] x subK[c] (0 = not
   * split); its sub-cell s is items[subStart[subOffset[c] + s] .. subStart[subOffset[c] + s + 1]).
   */
  subdivided = false;
  subK: Int32Array = i32(0);
  subOffset: Int32Array = i32(0);
  subStart: Int32Array = i32(0);
  subCursor: Int32Array = new Int32Array(MAX_SUBDIVISION * MAX_SUBDIVISION);
  subOf: Int32Array = new Int32Array(0);
  itemsCopy: Int32Array = new Int32Array(0);

  constructor(capacity: number) {
    this.items = i32(capacity);
    this.cellOf = i32(capacity);
  }

  build(xs: Float32Array, ys: Float32Array, count: number, worldW: number, worldH: number, minCellPx: number): void {
    const cols = Math.max(1, Math.floor(worldW / minCellPx));
    const rows = Math.max(1, Math.floor(worldH / minCellPx));
    this.subdivided = false;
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

  /**
   * Splits crowded cells, so that findNearest stays cheap when agents pile up: scanning whole cells
   * costs O(n^2) when n agents that are searching share a cell with n that are being searched.
   */
  subdivide(xs: Float32Array, ys: Float32Array): void {
    const { cols, rows, cellStart, items, subCursor } = this;
    if (Math.min(cols, rows) < MIN_CELLS_TO_SUBDIVIDE) return;
    const cellCount = cols * rows;
    if (this.subK.length < cellCount) {
      this.subK = i32(cellCount);
      this.subOffset = i32(cellCount);
    }
    if (this.subStart.length === 0) {
      this.subStart = i32(items.length); // enough: a split cell of n agents needs k*k + 1 <= n entries
      this.subOf = new Int32Array(items.length);
      this.itemsCopy = new Int32Array(items.length);
    }
    const { subK, subOffset, subStart, subOf, itemsCopy } = this;
    let offset = 0;
    for (let c = 0; c < cellCount; c++) {
      const start = cellStart[c];
      const end = cellStart[c + 1];
      const n = end - start;
      if (n <= DENSE_CELL_COUNT) {
        subK[c] = 0;
        continue;
      }
      const k = Math.min(MAX_SUBDIVISION, Math.ceil(Math.sqrt(n / AGENTS_PER_SUBCELL)));
      subK[c] = k;
      subOffset[c] = offset;
      const x0 = (c % cols) * this.cellW;
      const y0 = Math.floor(c / cols) * this.cellH;
      const invW = k / this.cellW;
      const invH = k / this.cellH;
      subCursor.fill(0, 0, k * k);
      for (let t = start; t < end; t++) {
        const i = items[t];
        const s = clampCell((ys[i] - y0) * invH, k) * k + clampCell((xs[i] - x0) * invW, k);
        subOf[t] = s;
        itemsCopy[t] = i;
        subCursor[s]++;
      }
      let slot = start;
      for (let s = 0; s < k * k; s++) {
        const count = subCursor[s];
        subStart[offset + s] = slot;
        subCursor[s] = slot;
        slot += count;
      }
      subStart[offset + k * k] = end;
      for (let t = start; t < end; t++) items[subCursor[subOf[t]]++] = itemsCopy[t];
      offset += k * k + 1;
    }
    this.subdivided = true;
  }

  /** The read-only state other threads need to query this grid. Arrays are shared, not copied. */
  snapshot(): GridSnapshot {
    const { cols, rows, cellW, cellH, cellStart, items, subdivided, subK, subOffset, subStart } = this;
    return { cols, rows, cellW, cellH, cellStart, items, subdivided, subK, subOffset, subStart };
  }

  /** Points this grid (e.g. a worker's local instance) at another grid's shared state. */
  attach(s: GridSnapshot): void {
    this.cols = s.cols;
    this.rows = s.rows;
    this.cellW = s.cellW;
    this.cellH = s.cellH;
    this.cellStart = s.cellStart;
    this.items = s.items;
    this.subdivided = s.subdivided;
    this.subK = s.subK;
    this.subOffset = s.subOffset;
    this.subStart = s.subStart;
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

  /**
   * Like cellsAround, but only the cells that the square of half-width radiusPx around (x, y) overlaps:
   * for a radius much smaller than a cell, usually one or two instead of nine.
   */
  cellsTouching(x: number, y: number, radiusPx: number): number {
    const { cols, rows, cellW, cellH } = this;
    const loX = Math.floor((x - radiusPx) / cellW);
    const loY = Math.floor((y - radiusPx) / cellH);
    const nx = Math.min(cols, Math.floor((x + radiusPx) / cellW) - loX + 1);
    const ny = Math.min(rows, Math.floor((y + radiusPx) / cellH) - loY + 1);
    if (this.cellList.length < nx * ny) this.cellList = i32(nx * ny * 2);
    const list = this.cellList;
    let n = 0;
    for (let dy = 0; dy < ny; dy++) {
      const yy = (((loY + dy) % rows) + rows) % rows;
      for (let dx = 0; dx < nx; dx++) list[n++] = yy * cols + ((((loX + dx) % cols) + cols) % cols);
    }
    this.cellListCount = n;
    return n;
  }

  nearestIndex = -1;
  nearestDistSq = Infinity;

  /**
   * Nearest agent to (x, y) on the torus, by expanding ring search that skips cells too far away to
   * beat the best so far. Sets nearestIndex (-1 if none) and nearestDistSq. With maxRing, gives up
   * after that many rings: the result is then exact only within maxRing cells. With withinDistSq,
   * only agents closer than that count.
   */
  findNearest(xs: Float32Array, ys: Float32Array, x: number, y: number, maxRing = Infinity, withinDistSq = Infinity): void {
    const { cols, rows, cellW, cellH, cellStart } = this;
    const worldW = cols * cellW;
    const worldH = rows * cellH;
    const cx = this.cellX(x);
    const cy = this.cellY(y);
    // Clamp ranges so no cell is visited twice when the ring wraps around the torus.
    const loX = (cols - 1) >> 1;
    const hiX = cols >> 1;
    const loY = (rows - 1) >> 1;
    const hiY = rows >> 1;
    const lastRing = Math.min(maxRing, Math.max(hiX, hiY));
    const cellMin = Math.min(cellW, cellH);
    this.nearestIndex = -1;
    this.nearestDistSq = withinDistSq;
    for (let r = 0; r <= lastRing; r++) {
      // Every cell of ring r is at least r - 1 cells away from the query point.
      const ringGap = (r - 1) * cellMin;
      if (r > 1 && ringGap * ringGap >= this.nearestDistSq) break;
      for (let dy = -r; dy <= r; dy++) {
        if (dy < -loY || dy > hiY) continue;
        const top = (cy + dy) * cellH;
        // Distance to the row, whichever way round the torus is shorter.
        const gapY = dy === 0 ? 0 : Math.max(0, dy < 0 ? Math.min(y - top - cellH, top + worldH - y) : Math.min(top - y, y - top - cellH + worldH));
        const gapY2 = gapY * gapY;
        if (gapY2 >= this.nearestDistSq) continue;
        let yy = cy + dy;
        let qy = y; // the query point, shifted to the same side of the torus seam as the cell
        if (yy < 0) {
          yy += rows;
          qy += worldH;
        } else if (yy >= rows) {
          yy -= rows;
          qy -= worldH;
        }
        const edgeRow = dy === -r || dy === r;
        for (let dx = -r; dx <= r; dx += edgeRow ? 1 : 2 * r) {
          if (dx < -loX || dx > hiX) continue;
          const left = (cx + dx) * cellW;
          const gapX = dx === 0 ? 0 : Math.max(0, dx < 0 ? Math.min(x - left - cellW, left + worldW - x) : Math.min(left - x, x - left - cellW + worldW));
          if (gapX * gapX + gapY2 >= this.nearestDistSq) continue;
          let xx = cx + dx;
          let qx = x;
          if (xx < 0) {
            xx += cols;
            qx += worldW;
          } else if (xx >= cols) {
            xx -= cols;
            qx -= worldW;
          }
          const c = yy * cols + xx;
          if (this.subdivided && this.subK[c] > 0) this.scanDenseCell(xs, ys, qx, qy, c, xx, yy);
          else this.scanItems(xs, ys, x, y, cellStart[c], cellStart[c + 1]);
          if (r === 0) break;
        }
      }
    }
  }

  scanItems(xs: Float32Array, ys: Float32Array, qx: number, qy: number, start: number, end: number): void {
    const items = this.items;
    const worldW = this.cols * this.cellW;
    const worldH = this.rows * this.cellH;
    const halfW = worldW * 0.5;
    const halfH = worldH * 0.5;
    let best = -1;
    let bestD2 = this.nearestDistSq;
    for (let k = start; k < end; k++) {
      const j = items[k];
      let dx = xs[j] - qx;
      let dy = ys[j] - qy;
      if (dx > halfW) dx -= worldW;
      else if (dx < -halfW) dx += worldW;
      if (dy > halfH) dy -= worldH;
      else if (dy < -halfH) dy += worldH;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = j;
      }
    }
    if (best >= 0) {
      this.nearestIndex = best;
      this.nearestDistSq = bestD2;
    }
  }

  /** Scans a split cell outward from the sub-cell closest to the query point, stopping at the best distance. */
  scanDenseCell(xs: Float32Array, ys: Float32Array, qx: number, qy: number, c: number, cellX: number, cellY: number): void {
    const k = this.subK[c];
    const base = this.subOffset[c];
    const subW = this.cellW / k;
    const subH = this.cellH / k;
    const lx = qx - cellX * this.cellW; // query point relative to the cell
    const ly = qy - cellY * this.cellH;
    const sx = clampCell(lx / subW, k);
    const sy = clampCell(ly / subH, k);
    const subStart = this.subStart;
    for (let dirY = 1; dirY >= -1; dirY -= 2) {
      for (let row = dirY > 0 ? sy : sy - 1; row >= 0 && row < k; row += dirY) {
        const gapY = Math.max(0, row * subH - ly, ly - (row + 1) * subH);
        if (gapY * gapY >= this.nearestDistSq) break;
        const rowBase = base + row * k;
        for (let dirX = 1; dirX >= -1; dirX -= 2) {
          for (let col = dirX > 0 ? sx : sx - 1; col >= 0 && col < k; col += dirX) {
            const gapX = Math.max(0, col * subW - lx, lx - (col + 1) * subW);
            if (gapX * gapX + gapY * gapY >= this.nearestDistSq) break;
            const s = rowBase + col;
            this.scanItems(xs, ys, qx, qy, subStart[s], subStart[s + 1]);
          }
        }
      }
    }
  }
}

function clampCell(v: number, count: number): number {
  const c = v | 0;
  return c < 0 ? 0 : c >= count ? count - 1 : c;
}
