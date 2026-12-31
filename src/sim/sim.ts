import { Agents } from "./agents.ts";
import { f32, i32, u8 } from "./alloc.ts";
import { BLOCK_COUNT, computeBlock, type ForceFrame, type ForceGrids } from "./kernels.ts";
import { Grid } from "./grid.ts";
import { NearestIndex } from "./nearest.ts";
import type { Params } from "./params.ts";
import { Rng, type Seed } from "./rng.ts";

/** Cell size of the fine grids used for nearest-neighbour searches and kills. */
const NEAR_CELL_PX = 24;

export interface StepStats {
  kills: number;
  preyBirths: number;
  predBirths: number;
  predDeaths: number;
}

export interface MouseState {
  active: boolean;
  x: number;
  y: number;
}

/**
 * Flocking prey + Lotka–Volterra predators. Follows the Processing sketch's per-frame rules
 * (see README.md), with grid neighbour search, optional neighbour sampling, and O(1) births/deaths.
 *
 * Step order: forces (predator–prey, mouse, flocking) -> integrate -> predation (+ predator births)
 * -> predator deaths -> prey births.
 */
export class Sim {
  params: Params;
  seed: Seed;
  /** Spawns, births and deaths. The force phase draws from blockRng instead. */
  rng: Rng;
  blockRng: Rng;
  prey: Agents;
  pred: Agents;
  preyGrid: Grid;
  preyNear: NearestIndex;
  predNear: NearestIndex;
  stepCount = 0;
  stats: StepStats = { kills: 0, preyBirths: 0, predBirths: 0, predDeaths: 0 };
  mouse: MouseState = { active: false, x: 0, y: 0 };
  /** Neighbours actually used by the last flock() call, summed over prey (for diagnostics). */
  neighbourTotal = 0;

  // Per-step scratch, sized to capacity
  preyAx: Float32Array;
  preyAy: Float32Array;
  /** Prey terms added after flocking normalization (many-to-many flee, mouse). */
  preyExtraAx: Float32Array;
  preyExtraAy: Float32Array;
  predAx: Float32Array;
  predAy: Float32Array;
  preyCounter: Int32Array;
  preyEaten: Uint8Array;
  predDead: Uint8Array;

  constructor(params: Params, seed: Seed, preyCount: number, predCount: number, capacity = 200_000) {
    this.params = params;
    this.seed = seed;
    this.rng = new Rng(seed);
    this.blockRng = new Rng(seed);
    this.prey = new Agents(capacity);
    this.pred = new Agents(capacity);
    this.preyGrid = new Grid(capacity);
    this.preyNear = new NearestIndex(capacity);
    this.predNear = new NearestIndex(capacity);
    this.preyAx = f32(capacity);
    this.preyAy = f32(capacity);
    this.preyExtraAx = f32(capacity);
    this.preyExtraAy = f32(capacity);
    this.predAx = f32(capacity);
    this.predAy = f32(capacity);
    this.preyCounter = i32(capacity);
    this.preyEaten = u8(capacity);
    this.predDead = u8(capacity);
    for (let i = 0; i < preyCount; i++) {
      this.spawnPrey(this.rng.range(0, params.worldWidthPx), this.rng.range(0, params.worldHeightPx));
    }
    for (let i = 0; i < predCount; i++) {
      this.spawnPred(this.rng.range(0, params.worldWidthPx), this.rng.range(0, params.worldHeightPx));
    }
  }

  spawnPrey(x: number, y: number): number {
    const p = this.params;
    const rng = this.rng;
    const speedMax = rng.range(p.preySpeedMin, p.preySpeedMax);
    // As in the original, newborn prey velocity components are drawn from ±preySpeedMax.
    return this.prey.add(
      x,
      y,
      rng.range(-p.preySpeedMax, p.preySpeedMax),
      rng.range(-p.preySpeedMax, p.preySpeedMax),
      speedMax,
      rng.range(p.preyAccelMin, p.preyAccelMax),
    );
  }

  spawnPred(x: number, y: number): number {
    const p = this.params;
    const rng = this.rng;
    const speedMax = rng.range(p.predSpeedMin, p.predSpeedMax);
    return this.pred.add(
      x,
      y,
      rng.range(-speedMax, speedMax),
      rng.range(-speedMax, speedMax),
      speedMax,
      rng.range(p.predAccelMin, p.predAccelMax),
    );
  }

  get grids(): ForceGrids {
    return { prey: this.preyGrid, preyNear: this.preyNear, predNear: this.predNear };
  }

  /** Single-threaded step. See ForcePool for the multi-threaded equivalent. */
  step(): void {
    const frame = this.beginStep();
    const grids = this.grids;
    let total = 0;
    for (let b = 0; b < BLOCK_COUNT; b++) total += computeBlock(frame, grids, b, this.blockRng);
    this.endStep(total);
  }

  /** Serial prologue: grids, sorting, serial-only forces. Returns the frame for the parallel force phase. */
  beginStep(): ForceFrame {
    const p = this.params;
    const W = p.worldWidthPx;
    const H = p.worldHeightPx;
    const prey = this.prey;
    const pred = this.pred;
    const nPrey = prey.count;
    const nPred = pred.count;

    // Cell size >= flock radius, so flocking only needs the 3x3 block around each prey. Agents are
    // then sorted by cell so that neighbours are contiguous in memory.
    this.preyGrid.build(prey.x, prey.y, nPrey, W, H, p.flockRadiusPx);
    prey.reorder(this.preyGrid.items);
    this.preyGrid.markReordered(nPrey);
    this.preyNear.build(prey.x, prey.y, nPrey, W, H, NEAR_CELL_PX);
    // Predators are sorted by their fine grid (only used for nearest-predator searches).
    this.predNear.fine.build(pred.x, pred.y, nPred, W, H, NEAR_CELL_PX);
    pred.reorder(this.predNear.fine.items);
    this.predNear.build(pred.x, pred.y, nPred, W, H, NEAR_CELL_PX);

    this.preyAx.fill(0, 0, nPrey);
    this.preyAy.fill(0, 0, nPrey);
    this.preyExtraAx.fill(0, 0, nPrey);
    this.preyExtraAy.fill(0, 0, nPrey);
    this.predAx.fill(0, 0, nPred);
    this.predAy.fill(0, 0, nPred);

    // 1v1 forces are computed in the parallel phase; these scatter writes across prey, so stay serial.
    if (!p.oneVsOne) this.interactManyToMany();
    if (this.mouse.active) this.mouseAttract();

    return {
      params: p,
      seed: this.seed,
      stepCount: this.stepCount,
      preyCount: nPrey,
      predCount: nPred,
      preyX: prey.x,
      preyY: prey.y,
      preyVx: prey.vx,
      preyVy: prey.vy,
      predX: pred.x,
      predY: pred.y,
      predVx: pred.vx,
      predVy: pred.vy,
      preyGrid: this.preyGrid.snapshot(),
      preyNear: this.preyNear.snapshot(),
      predNear: this.predNear.snapshot(),
      preyAx: this.preyAx,
      preyAy: this.preyAy,
      preyExtraAx: this.preyExtraAx,
      preyExtraAy: this.preyExtraAy,
      predAx: this.predAx,
      predAy: this.predAy,
    };
  }

  /** Serial epilogue: integrate motion, then predation, deaths and births. */
  endStep(neighbourTotal: number): void {
    const prey = this.prey;
    const pred = this.pred;
    this.neighbourTotal = neighbourTotal;
    this.integrate(prey, this.preyAx, this.preyAy);
    this.integrate(pred, this.predAx, this.predAy);

    this.stats.kills = 0;
    this.stats.preyBirths = 0;
    this.stats.predBirths = 0;
    this.stats.predDeaths = 0;
    this.predation();
    this.predatorDeaths();
    this.preyBirths();
    this.stepCount++;
  }

  /**
   * Every predator–prey pair within interactRadiusPx interacts with strength Kp*delta/d^1.5 (constant
   * Kp/64 below 16 px). Prey average over the predators in range; predators sum over prey.
   */
  interactManyToMany(): void {
    const p = this.params;
    const W = p.worldWidthPx;
    const H = p.worldHeightPx;
    const halfW = W * 0.5;
    const halfH = H * 0.5;
    const prey = this.prey;
    const pred = this.pred;
    const grid = this.preyGrid;
    const R = p.interactRadiusPx;
    const R2 = R * R;
    const K = p.interactStrength;
    const counter = this.preyCounter;
    counter.fill(0, 0, prey.count);
    const extraAx = this.preyExtraAx;
    const extraAy = this.preyExtraAy;
    const px = prey.x;
    const py = prey.y;
    const cellStart = grid.cellStart;
    const items = grid.items;
    for (let j = 0; j < pred.count; j++) {
      const xj = pred.x[j];
      const yj = pred.y[j];
      let ax = 0;
      let ay = 0;
      const nc = grid.cellsAround(xj, yj, R);
      const list = grid.cellList;
      for (let c = 0; c < nc; c++) {
        const cell = list[c];
        for (let k = cellStart[cell], end = cellStart[cell + 1]; k < end; k++) {
          const i = items[k];
          let dx = px[i] - xj;
          let dy = py[i] - yj;
          if (dx > halfW) dx -= W;
          else if (dx < -halfW) dx += W;
          if (dy > halfH) dy -= H;
          else if (dy < -halfH) dy += H;
          const d2 = dx * dx + dy * dy;
          if (d2 >= R2 || d2 === 0) continue;
          const d = Math.sqrt(d2);
          const s = d < 16 ? K / 64 : K / (d * Math.sqrt(d));
          extraAx[i] += s * dx;
          extraAy[i] += s * dy;
          counter[i]++;
          ax += s * dx;
          ay += s * dy;
        }
      }
      this.predAx[j] += ax;
      this.predAy[j] += ay;
    }
    for (let i = 0; i < prey.count; i++) {
      const n = counter[i];
      if (n > 1) {
        extraAx[i] /= n;
        extraAy[i] /= n;
      }
    }
  }

  /** Prey within mouseRadiusPx are pulled toward the mouse: Km*delta/d^1.5 (constant Km/64 below 16 px). */
  mouseAttract(): void {
    const p = this.params;
    const W = p.worldWidthPx;
    const H = p.worldHeightPx;
    const halfW = W * 0.5;
    const halfH = H * 0.5;
    const prey = this.prey;
    const grid = this.preyGrid;
    const mx = this.mouse.x;
    const my = this.mouse.y;
    const R = p.mouseRadiusPx;
    const R2 = R * R;
    const K = p.mouseStrength;
    const nc = grid.cellsAround(mx, my, R);
    const list = grid.cellList;
    for (let c = 0; c < nc; c++) {
      const cell = list[c];
      for (let k = grid.cellStart[cell], end = grid.cellStart[cell + 1]; k < end; k++) {
        const i = grid.items[k];
        let dx = mx - prey.x[i];
        let dy = my - prey.y[i];
        if (dx > halfW) dx -= W;
        else if (dx < -halfW) dx += W;
        if (dy > halfH) dy -= H;
        else if (dy < -halfH) dy += H;
        const d2 = dx * dx + dy * dy;
        if (d2 >= R2 || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const s = d < 16 ? K / 64 : K / (d * Math.sqrt(d));
        this.preyExtraAx[i] += s * dx;
        this.preyExtraAy[i] += s * dy;
      }
    }
  }

  /** Clamp |a| to accelMax, v += a, clamp |v| to speedMax, x += v, wrap on the torus. */
  integrate(a: Agents, ax: Float32Array, ay: Float32Array): void {
    const W = this.params.worldWidthPx;
    const H = this.params.worldHeightPx;
    const x = a.x;
    const y = a.y;
    const vx = a.vx;
    const vy = a.vy;
    for (let i = 0; i < a.count; i++) {
      let dvx = ax[i];
      let dvy = ay[i];
      const amax = a.accelMax[i];
      const a2 = dvx * dvx + dvy * dvy;
      if (a2 > amax * amax) {
        const f = amax / Math.sqrt(a2);
        dvx *= f;
        dvy *= f;
      }
      let nvx = vx[i] + dvx;
      let nvy = vy[i] + dvy;
      const vmax = a.speedMax[i];
      const v2 = nvx * nvx + nvy * nvy;
      if (v2 > vmax * vmax) {
        const f = vmax / Math.sqrt(v2);
        nvx *= f;
        nvy *= f;
      }
      vx[i] = nvx;
      vy[i] = nvy;
      let nx = x[i] + nvx;
      let ny = y[i] + nvy;
      if (nx < 0 || nx >= W) nx = ((nx % W) + W) % W;
      if (ny < 0 || ny >= H) ny = ((ny % H) + H) % H;
      x[i] = nx;
      y[i] = ny;
    }
  }

  /**
   * Each predator (not newborns) eats at most one prey within killRadiusPx, unless that would take
   * prey below minPrey. Each kill gives predBirthAttempts chances of predBirthChance to spawn a
   * predator at the parent's position.
   */
  predation(): void {
    const p = this.params;
    const W = p.worldWidthPx;
    const H = p.worldHeightPx;
    const halfW = W * 0.5;
    const halfH = H * 0.5;
    const prey = this.prey;
    const pred = this.pred;
    // Prey moved since the grids were built; the fine grid keeps dense flocks cheap to scan.
    const grid = this.preyNear.fine;
    grid.build(prey.x, prey.y, prey.count, W, H, Math.max(NEAR_CELL_PX, p.killRadiusPx));
    const eaten = this.preyEaten;
    const R2 = p.killRadiusPx * p.killRadiusPx;
    const nPred = pred.count;
    let alive = prey.count;
    let kills = 0;
    for (let j = 0; j < nPred && alive > p.minPrey; j++) {
      const xj = pred.x[j];
      const yj = pred.y[j];
      const nc = grid.cellsTouching(xj, yj, p.killRadiusPx);
      const list = grid.cellList;
      let victim = -1;
      for (let c = 0; c < nc && victim < 0; c++) {
        const cell = list[c];
        for (let k = grid.cellStart[cell], end = grid.cellStart[cell + 1]; k < end; k++) {
          const i = grid.items[k];
          if (eaten[i]) continue;
          let dx = prey.x[i] - xj;
          let dy = prey.y[i] - yj;
          if (dx > halfW) dx -= W;
          else if (dx < -halfW) dx += W;
          if (dy > halfH) dy -= H;
          else if (dy < -halfH) dy += H;
          if (dx * dx + dy * dy < R2) {
            victim = i;
            break;
          }
        }
      }
      if (victim < 0) continue;
      eaten[victim] = 1;
      alive--;
      kills++;
      for (let m = 0; m < p.predBirthAttempts; m++) {
        if (pred.count < p.maxPred && this.rng.next() < p.predBirthChance) {
          this.spawnPred(xj, yj);
          this.stats.predBirths++;
        }
      }
    }
    if (kills > 0) {
      for (let i = prey.count - 1; i >= 0; i--) {
        if (eaten[i]) {
          eaten[i] = 0;
          prey.remove(i);
        }
      }
    }
    this.stats.kills = kills;
  }

  /** Each predator alive at the start of the step dies with predDeathChance, down to minPred. */
  predatorDeaths(): void {
    const p = this.params;
    const pred = this.pred;
    const dead = this.predDead;
    const nOld = pred.count - this.stats.predBirths; // newborns are appended and don't die this step
    let deaths = 0;
    for (let j = 0; j < nOld; j++) {
      if (this.rng.next() < p.predDeathChance) {
        dead[j] = 1;
        deaths++;
      }
    }
    if (deaths === 0) return;
    deaths = 0;
    for (let j = nOld - 1; j >= 0; j--) {
      if (dead[j]) {
        dead[j] = 0;
        if (pred.count > p.minPred) {
          pred.remove(j);
          deaths++;
        }
      }
    }
    this.stats.predDeaths = deaths;
  }

  /** Each prey alive at the start of the step reproduces with preyBirthChance (logistic if a carrying capacity is set). */
  preyBirths(): void {
    const p = this.params;
    const prey = this.prey;
    const nOld = prey.count;
    const K = p.preyCarryingCapacity;
    let births = 0;
    for (let i = 0; i < nOld; i++) {
      if (prey.count >= p.maxPrey) break;
      let chance = p.preyBirthChance;
      if (K > 0) chance *= Math.max(0, 1 - prey.count / K);
      if (this.rng.next() < chance) {
        this.spawnPrey(prey.x[i], prey.y[i]);
        births++;
      }
    }
    this.stats.preyBirths = births;
  }
}
