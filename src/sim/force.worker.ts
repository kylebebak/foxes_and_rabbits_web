/// <reference lib="webworker" />
import type { ForceTask } from "./forcePool.ts";
import { runBlocks } from "./forcePool.ts";
import { Grid } from "./grid.ts";
import type { ForceGrids } from "./kernels.ts";
import { NearestIndex } from "./nearest.ts";
import { Rng } from "./rng.ts";

const grids: ForceGrids = { prey: new Grid(0), preyNear: new NearestIndex(0), predNear: new NearestIndex(0) };
const rng = new Rng([0, 0, 0, 0]); // reseeded for every block
let ctl: Int32Array | null = null;

self.onmessage = (e: MessageEvent<ForceTask | Int32Array>) => {
  if (e.data instanceof Int32Array) {
    ctl = e.data; // first message: the shared control words
    return;
  }
  const { frame, generation } = e.data;
  grids.prey.attach(frame.preyGrid);
  grids.preyNear.attach(frame.preyNear);
  grids.predNear.attach(frame.predNear);
  runBlocks(ctl!, frame, grids, generation, rng);
  self.postMessage(0);
};
