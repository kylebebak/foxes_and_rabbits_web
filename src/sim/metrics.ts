import type { Sim } from "./sim.ts";

export interface FlockMetrics {
  /** Mean over prey of |mean unit heading of itself + neighbours within flock radius|: 1 = aligned, ~0 = random. */
  localPolarization: number;
  /** Mean distance from a prey to its nearest prey (capped at flock radius). */
  meanNearestPx: number;
  /** Mean number of neighbours within flock radius (exact, not sampled). */
  meanNeighbours: number;
}

/** Exact flocking diagnostics on a sample of prey. Independent of the sim's own neighbour sampling. */
export function flockMetrics(sim: Sim, maxSampled = 2000): FlockMetrics {
  const p = sim.params;
  const W = p.worldWidthPx;
  const H = p.worldHeightPx;
  const prey = sim.prey;
  const n = prey.count;
  if (n === 0) return { localPolarization: 0, meanNearestPx: 0, meanNeighbours: 0 };
  const grid = sim.preyGrid;
  grid.build(prey.x, prey.y, n, W, H, p.flockRadiusPx);
  const R = p.flockRadiusPx;
  const R2 = R * R;
  const stride = Math.max(1, Math.floor(n / maxSampled));
  let polarSum = 0;
  let nearestSum = 0;
  let neighbourSum = 0;
  let sampled = 0;
  for (let i = 0; i < n; i += stride) {
    const xi = prey.x[i];
    const yi = prey.y[i];
    const si = Math.hypot(prey.vx[i], prey.vy[i]) || 1;
    let hx = prey.vx[i] / si;
    let hy = prey.vy[i] / si;
    let count = 0;
    let nearest2 = R2;
    const nc = grid.cellsAround(xi, yi, R);
    for (let c = 0; c < nc; c++) {
      const cell = grid.cellList[c];
      for (let k = grid.cellStart[cell], end = grid.cellStart[cell + 1]; k < end; k++) {
        const j = grid.items[k];
        if (j === i) continue;
        let dx = prey.x[j] - xi;
        let dy = prey.y[j] - yi;
        if (dx > W / 2) dx -= W;
        else if (dx < -W / 2) dx += W;
        if (dy > H / 2) dy -= H;
        else if (dy < -H / 2) dy += H;
        const d2 = dx * dx + dy * dy;
        if (d2 >= R2) continue;
        if (d2 < nearest2) nearest2 = d2;
        const sj = Math.hypot(prey.vx[j], prey.vy[j]) || 1;
        hx += prey.vx[j] / sj;
        hy += prey.vy[j] / sj;
        count++;
      }
    }
    polarSum += Math.hypot(hx, hy) / (count + 1);
    nearestSum += Math.sqrt(nearest2);
    neighbourSum += count;
    sampled++;
  }
  return {
    localPolarization: polarSum / sampled,
    meanNearestPx: nearestSum / sampled,
    meanNeighbours: neighbourSum / sampled,
  };
}
