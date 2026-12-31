import { i32 } from "./alloc.ts";
import type { ForceFrame, ForceGrids } from "./kernels.ts";
import { BLOCK_COUNT, computeBlock } from "./kernels.ts";
import { Rng } from "./rng.ts";
import type { Sim } from "./sim.ts";

export interface ForceTask {
  frame: ForceFrame;
  generation: number;
}

/**
 * Shared control words: [CLAIM] = generation << 16 | next unclaimed block, [DONE] = finished blocks,
 * then one neighbour total per block. The generation stops a worker that wakes late, still holding an
 * old step's task, from claiming blocks of the current step.
 */
export const CLAIM = 0;
export const DONE = 1;
export const TOTALS = 2;

/** Claims and runs blocks until none are left for this generation. Shared by the main thread and workers. */
export function runBlocks(ctl: Int32Array, f: ForceFrame, grids: ForceGrids, generation: number, rng: Rng): void {
  for (;;) {
    const word = Atomics.load(ctl, CLAIM);
    if (word >>> 16 !== generation) return;
    const b = word & 0xffff;
    if (b >= BLOCK_COUNT) return;
    if (Atomics.compareExchange(ctl, CLAIM, word, word + 1) !== word) continue;
    ctl[TOTALS + b] = computeBlock(f, grids, b, rng);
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
  ctl = i32(TOTALS + BLOCK_COUNT);
  generation = 0;
  rng = new Rng([0, 0, 0, 0]); // reseeded for every block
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
    const ctl = this.ctl;
    this.generation = (this.generation + 1) & 0x7fff;
    Atomics.store(ctl, DONE, 0);
    Atomics.store(ctl, CLAIM, this.generation << 16);
    const task: ForceTask = { frame, generation: this.generation };
    for (const worker of this.workers) worker.postMessage(task);
    runBlocks(ctl, frame, sim.grids, this.generation, this.rng);
    // Blocks still running on workers: wait for their "finished" messages.
    while (Atomics.load(ctl, DONE) < BLOCK_COUNT) await new Promise<void>((resolve) => (this.wake = resolve));
    this.wake = null;
    let total = 0;
    for (let b = 0; b < BLOCK_COUNT; b++) total += ctl[TOTALS + b];
    sim.endStep(total);
  }

  terminate(): void {
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }
}
