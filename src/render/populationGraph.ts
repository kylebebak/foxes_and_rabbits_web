/** Rolling prey/predator population history drawn on a 2D canvas, auto-scaled to the visible maximum. */
export class PopulationGraph {
  capacity: number;
  prey: Float32Array;
  pred: Float32Array;
  head = 0;
  length = 0;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.prey = new Float32Array(capacity);
    this.pred = new Float32Array(capacity);
  }

  push(preyCount: number, predCount: number): void {
    this.prey[this.head] = preyCount;
    this.pred[this.head] = predCount;
    this.head = (this.head + 1) % this.capacity;
    if (this.length < this.capacity) this.length++;
  }

  clear(): void {
    this.head = 0;
    this.length = 0;
  }

  /** ink/backdrop are "r, g, b" strings; preyColor/predColor are CSS colours. */
  draw(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, preyColor: string, predColor: string, ink: string, backdrop: string): void {
    ctx.fillStyle = `rgba(${backdrop}, 0.55)`;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = `rgba(${ink}, 0.15)`;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    if (this.length < 2) return;
    let max = 1;
    for (let k = 0; k < this.length; k++) max = Math.max(max, this.prey[k], this.pred[k]);
    const pad = 6;
    const plotH = h - 2 * pad;
    const series: readonly [Float32Array, string][] = [
      [this.prey, preyColor],
      [this.pred, predColor],
    ];
    for (const [values, color] of series) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let k = 0; k < this.length; k++) {
        // Oldest on the left, newest on the right.
        const idx = (this.head - this.length + k + this.capacity) % this.capacity;
        const px = x + pad + ((w - 2 * pad) * k) / (this.capacity - 1);
        const py = y + pad + plotH * (1 - values[idx] / max);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.fillStyle = `rgba(${ink}, 0.6)`;
    ctx.font = "11px ui-monospace, monospace";
    ctx.fillText(String(Math.round(max)), x + pad + 2, y + pad + 10);
  }
}
