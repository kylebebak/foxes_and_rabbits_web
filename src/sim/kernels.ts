import type { Grid, GridSnapshot } from "./grid.ts";
import type { NearestIndex, NearestSnapshot } from "./nearest.ts";
import type { Params } from "./params.ts";
import type { Rng, Seed } from "./rng.ts";

/**
 * Everything the parallel force phase reads or writes. Arrays are (ideally) SharedArrayBuffer-backed,
 * so posting a frame to a worker shares memory rather than copying it. Workers write disjoint index
 * ranges of the acceleration arrays.
 */
export interface ForceFrame {
  params: Params;
  seed: Seed;
  stepCount: number;
  preyCount: number;
  predCount: number;
  preyX: Float32Array;
  preyY: Float32Array;
  preyVx: Float32Array;
  preyVy: Float32Array;
  predX: Float32Array;
  predY: Float32Array;
  predVx: Float32Array;
  predVy: Float32Array;
  /** Flocking grid (cell = flock radius). Prey are sorted by it. */
  preyGrid: GridSnapshot;
  preyNear: NearestSnapshot;
  predNear: NearestSnapshot;
  /** In: zero. Out: total prey acceleration (flee + flocking, normalized, + extras). */
  preyAx: Float32Array;
  preyAy: Float32Array;
  /** In: terms added after flocking normalization (many-to-many flee, mouse). */
  preyExtraAx: Float32Array;
  preyExtraAy: Float32Array;
  /** In: many-to-many terms (or zero). Out: plus 1v1 chase. */
  predAx: Float32Array;
  predAy: Float32Array;
}

export interface ForceRange {
  preyLo: number;
  preyHi: number;
  predLo: number;
  predHi: number;
}

/**
 * Sampling candidates within the 3x3 cell block: only about pi/9 ≈ 35% of them fall inside the flock
 * radius, so sample about 3x the target neighbour count.
 */
const SAMPLE_OVERSCAN = 3;

export interface ForceGrids {
  prey: Grid;
  preyNear: NearestIndex;
  predNear: NearestIndex;
}

/**
 * The force phase is always split into this many blocks, however many threads share them. Each block
 * has its own random stream, so a seed gives the same run on any number of threads. Small blocks,
 * claimed dynamically, also mean that a descheduled thread just ends up doing fewer of them.
 */
export const BLOCK_COUNT = 64;

/** Runs block b of the force phase. Returns the number of flocking neighbours used. */
export function computeBlock(f: ForceFrame, grids: ForceGrids, b: number, rng: Rng): number {
  rng.reseed(f.seed, f.stepCount, b + 1); // block 0 is the sim's own stream
  const range: ForceRange = {
    preyLo: Math.floor((f.preyCount * b) / BLOCK_COUNT),
    preyHi: Math.floor((f.preyCount * (b + 1)) / BLOCK_COUNT),
    predLo: Math.floor((f.predCount * b) / BLOCK_COUNT),
    predHi: Math.floor((f.predCount * (b + 1)) / BLOCK_COUNT),
  };
  return computeForces(f, grids, range, rng);
}

/** Runs the force phase for one index range. Returns the number of flocking neighbours used. */
export function computeForces(f: ForceFrame, grids: ForceGrids, range: ForceRange, rng: Rng): number {
  const p = f.params;
  if (p.oneVsOne && f.preyCount > 0 && f.predCount > 0) {
    const chaseGain = p.chaseGain * p.interactStrength;
    const fleeGain = -p.fleeGain * p.interactStrength;
    // Predators toward their nearest prey; prey away from their nearest predator. As in the original,
    // the prey term goes into the flocking accumulator before it is divided by neighbour count.
    pursue(f, grids.preyNear, f.predX, f.predY, f.preyX, f.preyY, range.predLo, range.predHi, chaseGain, f.predAx, f.predAy, f.predVx, f.predVy, p.predTurnDamping);
    pursue(f, grids.predNear, f.preyX, f.preyY, f.predX, f.predY, range.preyLo, range.preyHi, fleeGain, f.preyAx, f.preyAy, null, null, 0);
  }
  return flock(f, grids.prey, range.preyLo, range.preyHi, rng);
}

/**
 * 1v1: each agent in [lo, hi) accelerates toward (gain > 0) or away from (gain < 0) its nearest
 * target with |gain|*delta/d^1.5, unlimited range.
 * turnDamping > 0 also brakes the velocity component perpendicular to the target direction, so a
 * chaser turns in instead of orbiting (a pure central pull plus a speed cap gives stable orbits).
 */
function pursue(
  f: ForceFrame,
  targets: NearestIndex,
  selfX: Float32Array,
  selfY: Float32Array,
  targetX: Float32Array,
  targetY: Float32Array,
  lo: number,
  hi: number,
  gain: number,
  outAx: Float32Array,
  outAy: Float32Array,
  selfVx: Float32Array | null,
  selfVy: Float32Array | null,
  turnDamping: number,
): void {
  const W = f.params.worldWidthPx;
  const H = f.params.worldHeightPx;
  const halfW = W * 0.5;
  const halfH = H * 0.5;
  for (let a = lo; a < hi; a++) {
    const t = targets.find(targetX, targetY, selfX[a], selfY[a]);
    if (t < 0) continue;
    let dx = targetX[t] - selfX[a];
    let dy = targetY[t] - selfY[a];
    if (dx > halfW) dx -= W;
    else if (dx < -halfW) dx += W;
    if (dy > halfH) dy -= H;
    else if (dy < -halfH) dy += H;
    const d2 = dx * dx + dy * dy;
    if (d2 === 0) continue;
    const d = Math.sqrt(d2);
    const s = gain / (d * Math.sqrt(d));
    outAx[a] += s * dx;
    outAy[a] += s * dy;
    if (turnDamping > 0 && selfVx && selfVy) {
      const ux = dx / d;
      const uy = dy / d;
      const along = selfVx[a] * ux + selfVy[a] * uy;
      outAx[a] -= turnDamping * (selfVx[a] - along * ux);
      outAy[a] -= turnDamping * (selfVy[a] - along * uy);
    }
  }
}

/**
 * Prey–prey flocking within flockRadiusPx, averaged over neighbours:
 * - alignment: Kv * v_j / sqrt(max(d, 10))
 * - cohesion/separation: Ks * delta * sign(d - Ls) / max(d, 7.5)^2
 * When neighbourSampleCount > 0 and the 3x3 block is crowded, an evenly strided sample of candidates
 * (random phase) is used, which gives unbiased averages at O(sample) cost per prey.
 */
function flock(f: ForceFrame, grid: Grid, lo: number, hi: number, rng: Rng): number {
  const p = f.params;
  const W = p.worldWidthPx;
  const H = p.worldHeightPx;
  const halfW = W * 0.5;
  const halfH = H * 0.5;
  const { preyX: px, preyY: py, preyVx: pvx, preyVy: pvy, preyAx, preyAy, preyExtraAx, preyExtraAy } = f;
  const R = p.flockRadiusPx;
  const R2 = R * R;
  const Kv = p.alignStrength;
  const Ks = p.spacingStrength;
  const Ls = p.spacingPx;
  const sampleTarget = p.neighbourSampleCount * SAMPLE_OVERSCAN;
  const cellStart = grid.cellStart;
  const list = grid.cellList;
  let neighbourTotal = 0;
  // Prey are sorted by cell, so the 3x3 block only changes when i leaves the current cell.
  let cellEnd = -1;
  let nc = 0;
  let candidates = 0;
  for (let i = lo; i < hi; i++) {
    const xi = px[i];
    const yi = py[i];
    if (i >= cellEnd) {
      nc = grid.cellsAround(xi, yi, R);
      cellEnd = cellStart[list[0] + 1];
      candidates = 0;
      for (let c = 0; c < nc; c++) candidates += cellStart[list[c] + 1] - cellStart[list[c]];
    }
    let stride = 1;
    let pos = 0;
    if (sampleTarget > 0 && candidates > sampleTarget) {
      stride = candidates / sampleTarget;
      pos = rng.next() * stride;
    }
    let ax = preyAx[i];
    let ay = preyAy[i];
    let n = 0;
    let base = 0;
    for (let c = 0; c < nc; c++) {
      const cell = list[c];
      const start = cellStart[cell];
      const limit = base + cellStart[cell + 1] - start;
      while (pos < limit) {
        const j = start + ((pos - base) | 0); // sorted: slot = index
        pos += stride;
        if (j === i) continue;
        let dx = px[j] - xi;
        let dy = py[j] - yi;
        if (dx > halfW) dx -= W;
        else if (dx < -halfW) dx += W;
        if (dy > halfH) dy -= H;
        else if (dy < -halfH) dy += H;
        const d2 = dx * dx + dy * dy;
        if (d2 >= R2) continue;
        const d = Math.sqrt(d2);
        const w = Kv / Math.sqrt(d > 10 ? d : 10);
        ax += w * pvx[j];
        ay += w * pvy[j];
        const dm = d > 7.5 ? d : 7.5;
        const s = (d >= Ls ? Ks : -Ks) / (dm * dm);
        ax += s * dx;
        ay += s * dy;
        n++;
      }
      base = limit;
    }
    if (n > 0) {
      ax /= n;
      ay /= n;
    }
    neighbourTotal += n;
    preyAx[i] = ax + preyExtraAx[i];
    preyAy[i] = ay + preyExtraAy[i];
  }
  return neighbourTotal;
}
