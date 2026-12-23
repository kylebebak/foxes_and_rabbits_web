import GUI from "lil-gui";
import { AgentRenderer } from "./render/agentRenderer.ts";
import { PopulationGraph } from "./render/populationGraph.ts";
import { defaultParams, type Params } from "./sim/params.ts";
import { sharedMemory } from "./sim/alloc.ts";
import { ForcePool } from "./sim/forcePool.ts";
import { Sim } from "./sim/sim.ts";

interface Settings {
  worldScale: number; // world px per screen (CSS) px
  initialPrey: number;
  initialPred: number;
  seed: number;
  stepsPerFrame: number;
  /** Frames (and so sim steps) per second; 120 Hz displays would otherwise run the sim twice as fast. */
  maxFps: number;
  paused: boolean;
  showGraph: boolean;
  preySizePx: number; // on-screen triangle length at the default world scale
  /** Shrink triangles as the world gets bigger, so dense flocks show structure instead of solid white. */
  autoSize: boolean;
  predScale: number;
  /** Worker threads for the force phase, in addition to the main thread (needs shared memory). */
  workers: number;
}

const settings: Settings = {
  worldScale: 1.6,
  initialPrey: 300,
  initialPred: 60,
  seed: 1,
  stepsPerFrame: 1,
  maxFps: 60,
  paused: false,
  showGraph: true,
  preySizePx: 9,
  autoSize: true,
  predScale: 1.5,
  workers: sharedMemory ? Math.max(0, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 2) - 1)) : 0,
};

const params: Params = {
  ...defaultParams(),
  // Logistic growth: prey births slow as the population nears the capacity. The hard cap is only a safety net.
  preyCarryingCapacity: 5000,
  maxPrey: 100_000,
  minPrey: 100,
  minPred: 40,
};

const simCanvas = document.getElementById("sim") as HTMLCanvasElement;
const overlay = document.getElementById("overlay") as HTMLCanvasElement;
const gl = simCanvas.getContext("webgl2", { antialias: true })!;
const ctx = overlay.getContext("2d")!;
const preyRenderer = new AgentRenderer(gl);
const predRenderer = preyRenderer;
const graph = new PopulationGraph(1200);

let sim = makeSim();
let pool: ForcePool | undefined;

let poolDirty = true;

/** Pool changes are applied between frames, never while a step is waiting on workers. */
function makePool(): void {
  poolDirty = true;
}

function applyPoolChange(): void {
  if (!poolDirty) return;
  poolDirty = false;
  pool?.terminate();
  pool = settings.workers > 0 && sharedMemory ? new ForcePool(settings.workers) : undefined;
}

function makeSim(): Sim {
  resizeWorld();
  graph.clear();
  return new Sim(params, settings.seed, settings.initialPrey, settings.initialPred);
}

function resizeWorld(): void {
  params.worldWidthPx = Math.round(window.innerWidth * settings.worldScale);
  params.worldHeightPx = Math.round(window.innerHeight * settings.worldScale);
}

function resizeCanvases(): void {
  const dpr = window.devicePixelRatio || 1;
  for (const c of [simCanvas, overlay]) {
    c.width = Math.round(window.innerWidth * dpr);
    c.height = Math.round(window.innerHeight * dpr);
  }
  resizeWorld();
}
window.addEventListener("resize", resizeCanvases);
resizeCanvases();

// ---- Input ----
const keysDown: Set<string> = new Set();
let mouseScreenX = 0;
let mouseScreenY = 0;

function updateMouseWorld(): void {
  sim.mouse.x = mouseScreenX * settings.worldScale;
  sim.mouse.y = mouseScreenY * settings.worldScale;
}

simCanvas.addEventListener("pointerdown", (e) => {
  sim.mouse.active = true;
  simCanvas.setPointerCapture(e.pointerId);
});
window.addEventListener("pointerup", () => (sim.mouse.active = false));
window.addEventListener("pointermove", (e) => {
  mouseScreenX = e.clientX;
  mouseScreenY = e.clientY;
});
window.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).tagName === "INPUT") return;
  keysDown.add(e.key);
  if (e.key === "g") settings.showGraph = !settings.showGraph;
  else if (e.key === "v") params.oneVsOne = !params.oneVsOne;
  else if (e.key === " ") settings.paused = !settings.paused;
  else if (e.key === "r") sim = makeSim();
  else return;
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
  e.preventDefault();
});
window.addEventListener("keyup", (e) => keysDown.delete(e.key));
window.addEventListener("blur", () => keysDown.clear());

/** Held keys add/remove agents every frame, as in the original (shift = 10 per frame). */
function applyHeldKeys(): void {
  const n = keysDown.has("Shift") ? 10 : 1;
  for (let k = 0; k < n; k++) {
    if (keysDown.has("=") || keysDown.has("+")) {
      if (sim.prey.count < params.maxPrey) sim.spawnPrey(sim.mouse.x, sim.mouse.y);
    }
    if ((keysDown.has("-") || keysDown.has("_")) && sim.prey.count > params.minPrey) sim.prey.remove(sim.prey.count - 1);
    if (keysDown.has("2") || keysDown.has("@")) sim.spawnPred(sim.mouse.x, sim.mouse.y);
    if ((keysDown.has("1") || keysDown.has("!")) && sim.pred.count > params.minPred) sim.pred.remove(sim.pred.count - 1);
  }
}

// ---- GUI ----
const gui = new GUI({ title: "Foxes and Rabbits" });
const simFolder = gui.addFolder("Simulation");
simFolder.add(settings, "paused");
simFolder.add(settings, "stepsPerFrame", 1, 10, 1).name("steps / frame");
simFolder.add(settings, "maxFps", 10, 120, 1).name("max fps");
simFolder
  .add(settings, "workers", 0, sharedMemory ? 15 : 0, 1)
  .name(sharedMemory ? "worker threads" : "worker threads (no SAB)")
  .onChange(makePool);
simFolder.add(settings, "worldScale", 0.5, 6, 0.1).name("world scale").onChange(resizeWorld);
simFolder.add(settings, "initialPrey", 0, 20000, 10).name("initial prey");
simFolder.add(settings, "initialPred", 0, 20000, 10).name("initial predators");
simFolder.add(settings, "seed", 1, 1000, 1);
simFolder.add({ reset: () => (sim = makeSim()) }, "reset").name("reset (r)");
simFolder.add(settings, "showGraph").name("graph (g)");
simFolder.add(settings, "preySizePx", 1, 30, 0.5).name("triangle size");
simFolder.add(settings, "autoSize").name("shrink with world");

const flockFolder = gui.addFolder("Flocking");
flockFolder.add(params, "flockRadiusPx", 10, 200, 1).name("radius [Lv]");
flockFolder.add(params, "alignStrength", 0, 2, 0.01).name("alignment [Kv]");
flockFolder.add(params, "spacingPx", 2, 80, 0.5).name("spacing [Ls]");
flockFolder.add(params, "spacingStrength", 0, 3, 0.01).name("spacing strength [Ks]");
flockFolder.add(params, "neighbourSampleCount", 0, 128, 1).name("neighbour sample (0=all)");

const predFolder = gui.addFolder("Predation");
predFolder.add(params, "oneVsOne").name("1 v 1 (v)");
predFolder.add(params, "interactStrength", 0, 20, 0.1).name("strength [Kp]");
predFolder.add(params, "chaseGain", 0, 40, 0.5).name("chase 1v1 [K1]");
predFolder.add(params, "fleeGain", 0, 60, 0.5).name("flee 1v1 [K1prey]");
predFolder.add(params, "interactRadiusPx", 20, 400, 1).name("range m2m [Lp]");
predFolder.add(params, "killRadiusPx", 1, 20, 0.1).name("kill radius [Lk]");

const popFolder = gui.addFolder("Population");
popFolder.add(params, "preyBirthChance", 0, 0.05, 0.0005).name("prey birth [rs]");
popFolder.add(params, "predDeathChance", 0, 0.05, 0.0005).name("pred death [drp]");
popFolder.add(params, "predBirthChance", 0, 1, 0.01).name("pred birth / kill [birthf]");
popFolder.add(params, "predBirthAttempts", 0, 4, 1).name("pred births max [maxbirth]");
popFolder.add(params, "minPrey", 0, 2000, 1).name("min prey");
popFolder.add(params, "preyCarryingCapacity", 0, 100_000, 100).name("prey capacity (0=off)");
popFolder.add(params, "maxPrey", 100, 200_000, 100).name("prey hard cap");
popFolder.add(params, "minPred", 0, 2000, 1).name("min predators");
popFolder.add(params, "maxPred", 100, 100_000, 100).name("max predators");

const motionFolder = gui.addFolder("Motion").close();
motionFolder.add(params, "preySpeedMin", 0, 20, 0.1).name("prey speed min");
motionFolder.add(params, "preySpeedMax", 0, 20, 0.1).name("prey speed max");
motionFolder.add(params, "preyAccelMin", 0, 5, 0.01).name("prey accel min");
motionFolder.add(params, "preyAccelMax", 0, 5, 0.01).name("prey accel max");
motionFolder.add(params, "predSpeedMin", 0, 20, 0.1).name("pred speed min");
motionFolder.add(params, "predSpeedMax", 0, 20, 0.1).name("pred speed max");
motionFolder.add(params, "predAccelMin", 0, 5, 0.01).name("pred accel min");
motionFolder.add(params, "predAccelMax", 0, 5, 0.01).name("pred accel max");
motionFolder.add(params, "mouseRadiusPx", 10, 1000, 1).name("mouse radius [Lm]");
motionFolder.add(params, "mouseStrength", 0, 50, 0.5).name("mouse strength [Km]");

// ---- Loop ----
interface Perf {
  fps: number;
  simMs: number;
  renderMs: number;
}
const perf: Perf = { fps: 0, simMs: 0, renderMs: 0 };
let lastFrameMs = performance.now();
const smooth = (prev: number, next: number): number => prev * 0.9 + next * 0.1;

async function frame(now: number): Promise<void> {
  // Skip display refreshes beyond maxFps (a little slack so 60 Hz displays don't drop to 30).
  if (now - lastFrameMs < 1000 / settings.maxFps - 2) {
    requestAnimationFrame(frame);
    return;
  }
  perf.fps = smooth(perf.fps, 1000 / Math.max(1, now - lastFrameMs));
  lastFrameMs = now;
  applyPoolChange();
  updateMouseWorld();
  applyHeldKeys();

  const t0 = performance.now();
  if (!settings.paused) {
    for (let s = 0; s < settings.stepsPerFrame; s++) {
      if (pool) await pool.step(sim);
      else sim.step();
      graph.push(sim.prey.count, sim.pred.count);
    }
  }
  const t1 = performance.now();
  render();
  perf.simMs = smooth(perf.simMs, t1 - t0);
  perf.renderMs = smooth(perf.renderMs, performance.now() - t1);
  requestAnimationFrame(frame);
// Keep the panel in sync with values changed from code or keys.
setInterval(() => gui.controllersRecursive().forEach((c) => c.updateDisplay()), 500);
}

function render(): void {
  const W = params.worldWidthPx;
  const H = params.worldHeightPx;
  gl.viewport(0, 0, simCanvas.width, simCanvas.height);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  // On-screen lengths in CSS px; world px = screen px * worldScale.
  const preyScreenPx = settings.autoSize
    ? settings.preySizePx * Math.min(1, (1.6 / settings.worldScale) ** 0.85)
    : settings.preySizePx;
  const predScreenPx = Math.max(preyScreenPx * settings.predScale, 5); // keep predators findable
  const preyLen = preyScreenPx * settings.worldScale;
  const predLen = predScreenPx * settings.worldScale;
  preyRenderer.draw(sim.prey, W, H, preyLen, preyLen * 0.5, [1, 1, 1, 1]);
  // Predators on top, so they stay visible inside dense flocks.
  predRenderer.draw(sim.pred, W, H, predLen, predLen * 0.5, [1, 0.15, 0.15, 1]);

  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  ctx.font = "12px ui-monospace, monospace";
  ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
  ctx.fillRect(6, 6, 470, 68);
  ctx.fillStyle = "#fff";
  ctx.fillText(`prey  ${sim.prey.count}`, 12, 20);
  ctx.fillStyle = "#ff4040";
  ctx.fillText(`pred  ${sim.pred.count}`, 12, 36);
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.fillText(`${perf.fps.toFixed(0)} fps  sim ${perf.simMs.toFixed(1)} ms  draw ${perf.renderMs.toFixed(1)} ms  step ${sim.stepCount}  threads ${pool?.threadCount ?? 1}`, 12, 52);
  ctx.fillText(`world ${W}×${H}  ${params.oneVsOne ? "1v1" : "many-to-many"}`, 12, 68);
  if (settings.showGraph) {
    const gw = Math.min(520, window.innerWidth * 0.4);
    graph.draw(ctx, 12, window.innerHeight - 160 - 28, gw, 160);
  }
}

// Debug handle for headless-browser introspection
(window as unknown as { app: unknown }).app = {
  get sim() {
    return sim;
  },
  settings,
  params,
  perf,
  get threads() {
    return pool?.threadCount ?? 1;
  },
  setWorkers(n: number) {
    settings.workers = n;
    makePool();
  },
  reset() {
    sim = makeSim();
  },
};

requestAnimationFrame(frame);

window.addEventListener("unhandledrejection", (e) => console.error("unhandled rejection:", e.reason?.stack ?? e.reason));
