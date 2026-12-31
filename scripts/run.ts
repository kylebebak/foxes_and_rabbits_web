/**
 * Headless sim runner: logs populations, timing and flock metrics; optionally writes PNG snapshots.
 *
 *   node scripts/run.ts --steps=3000 --prey=200 --pred=30 --every=100 --snap=500,1500 \
 *     --p.worldWidthPx=2000 --p.maxPrey=5000 --p.neighbourSampleCount=0
 */
import { mkdirSync } from "node:fs";
import { flockMetrics } from "../src/sim/metrics.ts";
import { defaultParams, type Params } from "../src/sim/params.ts";
import { parseSeed } from "../src/sim/rng.ts";
import { Sim } from "../src/sim/sim.ts";
import { snapshot } from "./png.ts";

const argByName = new Map<string, string>();
for (const arg of process.argv.slice(2)) {
  const m = /^--([^=]+)=(.*)$/.exec(arg);
  if (m) argByName.set(m[1], m[2]);
}
const num = (name: string, fallback: number): number => (argByName.has(name) ? Number(argByName.get(name)) : fallback);

const params: Params = defaultParams();
for (const [name, value] of argByName) {
  if (!name.startsWith("p.")) continue;
  const key = name.slice(2) as keyof Params;
  if (!(key in params)) throw new Error(`unknown param ${key}`);
  (params as unknown as Record<string, number | boolean>)[key] = typeof params[key] === "boolean" ? value === "true" : Number(value);
}

const steps = num("steps", 3000);
const every = num("every", 100);
const seed = argByName.get("seed") ?? "1"; // any text, or a seed copied from the app
const snapSteps: Set<number> = new Set((argByName.get("snap") ?? "").split(",").filter(Boolean).map(Number));
const outDir = argByName.get("out") ?? "out";
const metricsOn = argByName.get("metrics") !== "false";
if (snapSteps.size > 0) mkdirSync(outDir, { recursive: true });

const sim = new Sim(params, parseSeed(seed), num("prey", 25), num("pred", 15));
console.log(`seed ${seed} world ${params.worldWidthPx}x${params.worldHeightPx} sample=${params.neighbourSampleCount} 1v1=${params.oneVsOne}`);
console.log("step   prey   pred  ms/step  nbrUsed  polar  nnPx  nbrExact");

let windowMs = 0;
let windowSteps = 0;
let windowNbr = 0;
let totalMs = 0;
for (let s = 1; s <= steps; s++) {
  const t0 = performance.now();
  sim.step();
  const dt = performance.now() - t0;
  windowMs += dt;
  totalMs += dt;
  windowSteps++;
  windowNbr += sim.prey.count > 0 ? sim.neighbourTotal / sim.prey.count : 0;
  if (snapSteps.has(s)) snapshot(sim, `${outDir}/snap-${String(s).padStart(5, "0")}.png`);
  if (s % every === 0) {
    const m = metricsOn ? flockMetrics(sim) : undefined;
    console.log(
      [
        String(s).padStart(5),
        String(sim.prey.count).padStart(6),
        String(sim.pred.count).padStart(6),
        (windowMs / windowSteps).toFixed(2).padStart(8),
        (windowNbr / windowSteps).toFixed(1).padStart(8),
        m ? m.localPolarization.toFixed(2).padStart(6) : "",
        m ? m.meanNearestPx.toFixed(1).padStart(5) : "",
        m ? m.meanNeighbours.toFixed(1).padStart(9) : "",
      ].join(" "),
    );
    windowMs = 0;
    windowSteps = 0;
    windowNbr = 0;
  }
}
console.log(`mean ${(totalMs / steps).toFixed(2)} ms/step over ${steps} steps`);
