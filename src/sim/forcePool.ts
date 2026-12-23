import { i32 } from "./alloc.ts";
import type { ForceFrame, ForceGrids, ForceRange } from "./kernels.ts";
import { computeForces } from "./kernels.ts";
import { Rng } from "./rng.ts";
import type { Sim } from "./sim.ts";

export interface ForceTask {
  frame: ForceFrame;
  generation: number;
  blockCount: number;
}

/**
 * Small blocks, claimed dynamically: a thread that the OS descheduled or put on an efficiency core
 * just ends up doing fewer blocks, instead of the whole step waiting for its fixed share.
 */
const BLOCKS_PER_THREAD = 8;
const MAX_BLOCKS = 4096;

/**
 * Shared control words: [CLAIM] = generation << 16 | next unclaimed block, [DONE] = finished blocks,
 * then one neighbour total per block. The generation stops a worker that wakes late, still holding an
 * old step's task, from claiming blocks of the current step.
 */
export const CLAIM = 0;
export const DONE = 1;
export const TOTALS = 2;

export function blockRange(f: ForceFrame, b: number, blockCount: number): ForceRange {
  return {
    preyLo: Math.floor((f.preyCount * b) / blockCount),
    preyHi: Math.floor((f.preyCount * (b + 1)) / blockCount),
    predLo: Math.floor((f.predCount * b) / blockCount),
    predHi: Math.floor((f.predCount * (b + 1)) / blockCount),
  };
}

/** Claims and runs blocks until none are left for this generation. Shared by the main thread and workers. */
export function runBlocks(ctl: Int32Array, f: ForceFrame, grids: ForceGrids, generation: number, blockCount: number, rng: Rng): void {
  for (;;) {
    const word = Atomics.load(ctl, CLAIM);
    if (word >>> 16 !== generation) return;
    const b = word & 0xffff;
    if (b >= blockCount) return;
    if (Atomics.compareExchange(ctl, CLAIM, word, word + 1) !== word) continue;
    rng.state = (f.stepCount * 7919 + b * 104729 + 1) >>> 0; // per block, so results don't depend on which thread ran it
    ctl[TOTALS + b] = computeForces(f, grids, blockRange(f, b, blockCount), rng);
    Atomics.add(ctl, DONE, 1);
  }
}

/**
 * Runs the force phase (the ~90% of a step that is flocking + nearest-neighbour search) across Web
 * Workers sharing the sim's memory, with the calling thread taking blocks too. Needs shared memory
 * (cross-origin isolation).
 */
export class ForcePool {
  workers: Worker[] = [];
  ctl = i32(TOTALS + MAX_BLOCKS);
  generation = 0;
  rng = new Rng(1);
  wake: (() => void) | null = null;

  constructor(workerCount: number) {
    for (let k = 0; k < workerCount; k++) {
      const worker = new Worker(new URL("./force.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = () => this.wake?.();
      worker.postMessage(this.ctl);
      this.workers.push(worker);
    }
  }

  get threadCount(): number {
    return this.workers.length + 1;
  }

  async step(sim: Sim): Promise<void> {
    const frame = sim.beginStep();
    const blockCount = Math.min(MAX_BLOCKS, this.threadCount * BLOCKS_PER_THREAD);
    const ctl = this.ctl;
    this.generation = (this.generation + 1) & 0x7fff;
    Atomics.store(ctl, DONE, 0);
    Atomics.store(ctl, CLAIM, this.generation << 16);
    const task: ForceTask = { frame, generation: this.generation, blockCount };
    for (const worker of this.workers) worker.postMessage(task);
    runBlocks(ctl, frame, sim.grids, this.generation, blockCount, this.rng);
    // Blocks still running on workers: wait for their "finished" messages.
    while (Atomics.load(ctl, DONE) < blockCount) await new Promise<void>((resolve) => (this.wake = resolve));
    this.wake = null;
    let total = 0;
    for (let b = 0; b < blockCount; b++) total += ctl[TOTALS + b];
    sim.endStep(total);
  }

  terminate(): void {
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }
}
