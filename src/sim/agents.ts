import { f32 } from "./alloc.ts";

/** Struct-of-arrays agent storage with fixed capacity and O(1) swap-remove. */
export class Agents {
  count = 0;
  capacity: number;
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  speedMax: Float32Array;
  accelMax: Float32Array;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.x = f32(capacity);
    this.y = f32(capacity);
    this.vx = f32(capacity);
    this.vy = f32(capacity);
    this.speedMax = f32(capacity);
    this.accelMax = f32(capacity);
  }

  /** Returns the new index, or -1 if full. */
  add(x: number, y: number, vx: number, vy: number, speedMax: number, accelMax: number): number {
    if (this.count >= this.capacity) return -1;
    const i = this.count++;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.speedMax[i] = speedMax;
    this.accelMax[i] = accelMax;
    return i;
  }

  // Double buffers for reorder()
  xAlt: Float32Array | undefined;
  yAlt: Float32Array | undefined;
  vxAlt: Float32Array | undefined;
  vyAlt: Float32Array | undefined;
  speedMaxAlt: Float32Array | undefined;
  accelMaxAlt: Float32Array | undefined;

  /** Permutes agents so new index k holds old agent order[k]. Used to sort by grid cell for cache locality. */
  reorder(order: Int32Array): void {
    const n = this.count;
    const cap = this.capacity;
    const xAlt = (this.xAlt ??= f32(cap));
    const yAlt = (this.yAlt ??= f32(cap));
    const vxAlt = (this.vxAlt ??= f32(cap));
    const vyAlt = (this.vyAlt ??= f32(cap));
    const sAlt = (this.speedMaxAlt ??= f32(cap));
    const aAlt = (this.accelMaxAlt ??= f32(cap));
    const { x, y, vx, vy, speedMax, accelMax } = this;
    for (let k = 0; k < n; k++) {
      const i = order[k];
      xAlt[k] = x[i];
      yAlt[k] = y[i];
      vxAlt[k] = vx[i];
      vyAlt[k] = vy[i];
      sAlt[k] = speedMax[i];
      aAlt[k] = accelMax[i];
    }
    this.xAlt = x;
    this.yAlt = y;
    this.vxAlt = vx;
    this.vyAlt = vy;
    this.speedMaxAlt = speedMax;
    this.accelMaxAlt = accelMax;
    this.x = xAlt;
    this.y = yAlt;
    this.vx = vxAlt;
    this.vy = vyAlt;
    this.speedMax = sAlt;
    this.accelMax = aAlt;
  }

  /** Moves the last agent into slot i. Remove in descending index order when removing several. */
  remove(i: number): void {
    const last = --this.count;
    if (i === last) return;
    this.x[i] = this.x[last];
    this.y[i] = this.y[last];
    this.vx[i] = this.vx[last];
    this.vy[i] = this.vy[last];
    this.speedMax[i] = this.speedMax[last];
    this.accelMax[i] = this.accelMax[last];
  }
}
