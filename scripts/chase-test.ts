// Scratch experiment: steps for predators to catch a lone prey (orbiting shows up as long catch times).
import { defaultParams } from "../src/sim/params.ts";
import { parseSeed } from "../src/sim/rng.ts";
import { Sim } from "../src/sim/sim.ts";

for (const [lo, hi, damp] of [[1, 2, 0], [2, 3, 0], [1, 2, 0.3], [1, 2, 0.6], [1.5, 2.5, 0.3]]) {
  const catchSteps: number[] = [];
  for (let seed = 1; seed <= 200; seed++) {
    const p = { ...defaultParams(), worldWidthPx: 1500, worldHeightPx: 1500, minPrey: 0, minPred: 0, preyBirthChance: 0, predDeathChance: 0, predBirthAttempts: 0, predAccelMin: lo, predAccelMax: hi, predTurnDamping: damp };
    const sim = new Sim(p, parseSeed(String(seed)), 1, 3);
    let s = 0;
    while (sim.prey.count > 0 && s < 3000) { sim.step(); s++; }
    catchSteps.push(s);
  }
  catchSteps.sort((a, b) => a - b);
  const q = (f: number) => catchSteps[Math.floor(f * (catchSteps.length - 1))];
  console.log(`accel ${lo}-${hi} damp ${damp}: catch steps median ${q(0.5)}  p90 ${q(0.9)}  never(3000) ${catchSteps.filter((x) => x >= 3000).length}/200`);
}
