import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import type { Agents } from "../src/sim/agents.ts";
import type { Sim } from "../src/sim/sim.ts";

/** Minimal RGBA raster with triangle fill and PNG output, for headless snapshots. */
export class Raster {
  width: number;
  height: number;
  pixels: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height * 4);
    for (let i = 3; i < this.pixels.length; i += 4) this.pixels[i] = 255;
  }

  fillTriangle(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, rgb: readonly [number, number, number]): void {
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const maxX = Math.min(this.width - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const maxY = Math.min(this.height - 1, Math.ceil(Math.max(ay, by, cy)));
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area === 0) return;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
        const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const o = (y * this.width + x) * 4;
        this.pixels[o] = rgb[0];
        this.pixels[o + 1] = rgb[1];
        this.pixels[o + 2] = rgb[2];
      }
    }
  }

  writePng(path: string): void {
    const { width, height, pixels } = this;
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) {
      raw[y * (width * 4 + 1)] = 0;
      Buffer.from(pixels.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
    }
    const chunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(td));
      return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    writeFileSync(path, png);
  }
}

/** Draws agents as triangles pointing along their velocity, like the original sketch. */
function drawAgents(r: Raster, a: Agents, scale: number, lengthPx: number, widthPx: number, rgb: readonly [number, number, number]): void {
  for (let i = 0; i < a.count; i++) {
    const s = Math.hypot(a.vx[i], a.vy[i]);
    const ux = s > 0 ? a.vx[i] / s : 1;
    const uy = s > 0 ? a.vy[i] / s : 0;
    const tx = a.x[i] * scale;
    const ty = a.y[i] * scale;
    const bx = tx - ux * lengthPx * scale;
    const by = ty - uy * lengthPx * scale;
    const hw = (widthPx / 2) * scale;
    r.fillTriangle(tx, ty, bx - uy * hw, by + ux * hw, bx + uy * hw, by - ux * hw, rgb);
  }
}

export function snapshot(sim: Sim, path: string, maxWidthPx = 1200): void {
  const p = sim.params;
  const scale = Math.min(1, maxWidthPx / p.worldWidthPx);
  const r = new Raster(Math.round(p.worldWidthPx * scale), Math.round(p.worldHeightPx * scale));
  // Keep agents visible when downscaled
  const minScale = Math.max(scale, 0.6);
  const size = minScale / scale;
  drawAgents(r, sim.pred, scale, 18 * size, 9 * size, [255, 0, 0]);
  drawAgents(r, sim.prey, scale, 12 * size, 6 * size, [255, 255, 255]);
  r.writePng(path);
}
