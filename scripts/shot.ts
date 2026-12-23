/**
 * Serves the app with Vite, opens it in headless Chromium, waits, then saves screenshots and logs
 * window.app state. Lets the browser build be checked without a screen.
 *
 *   node scripts/shot.ts --wait=8000 --shots=3 --out=out/browser --query="..."
 *   (--eval="app.settings.stepsPerFrame=2" runs JS in the page before waiting)
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { createServer } from "vite";

const argByName = new Map<string, string>();
for (const arg of process.argv.slice(2)) {
  const m = /^--([^=]+)=(.*)$/.exec(arg);
  if (m) argByName.set(m[1], m[2]);
}
const waitMs = Number(argByName.get("wait") ?? 6000);
const shots = Number(argByName.get("shots") ?? 1);
const outDir = argByName.get("out") ?? "out/browser";
const width = Number(argByName.get("width") ?? 1440);
const height = Number(argByName.get("height") ?? 900);
mkdirSync(outDir, { recursive: true });

const server = await createServer({ server: { port: 5199 }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width, height } });
page.on("console", (m) => console.log(`[page ${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => console.log(`[page error] ${e.message}`));
await page.goto("http://localhost:5199/");
const evalJs = argByName.get("eval");
if (evalJs) await page.evaluate(evalJs);

const renderer = await page.evaluate(() => {
  const gl = document.createElement("canvas").getContext("webgl2");
  const ext = gl?.getExtension("WEBGL_debug_renderer_info");
  return ext ? gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";
});
console.log(`renderer: ${renderer}`);

for (let s = 0; s < shots; s++) {
  await page.waitForTimeout(waitMs);
  const state = await page.evaluate(() => {
    const app = (window as unknown as { app: { sim: { stepCount: number; prey: { count: number }; pred: { count: number } }; perf: Record<string, number> } }).app;
    return { threads: (app as unknown as { threads: number }).threads, step: app.sim.stepCount, prey: app.sim.prey.count, pred: app.sim.pred.count, ...app.perf };
  });
  console.log(JSON.stringify(state, (_k, v) => (typeof v === "number" ? Math.round(v * 10) / 10 : v)));
  await page.screenshot({ path: `${outDir}/shot-${s}.png` });
}
await browser.close();
await server.close();
