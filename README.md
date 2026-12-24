# Foxes and Rabbits (web)

A browser simulation that combines **flocking** (boids-style swarming) with **predator–prey population dynamics** (Lotka–Volterra). Prey (white, "rabbits") flock and breed. Predators (red, "foxes") chase prey, eat them, reproduce when they eat, and die off at a constant rate. The populations cycle instead of settling down: prey boom, predators boom on the surplus, prey crash, predators starve, repeat.

It's a TypeScript + WebGL2 port of a Processing sketch from about 2006, and it runs tens of thousands of agents in real time (capped at 30 fps by default, which is easier to watch; it can go well past 50). The original capped prey at 500.

![The app: flocks of prey, packs of predators, and the population graph showing a prey boom up to the carrying capacity followed by a crash](docs/screenshot.png)

*White line = prey count, red line = predator count, newest values at the right.*

## Running

```sh
npm install
npm run dev                      # app at http://localhost:5173 (multi-threaded: the dev server sends COOP/COEP)
npm run deploy                   # build + deploy to Cloudflare (wrangler; run `npx wrangler login` once)
```

Live at https://foxes-and-rabbits.foxes-and-rabbits-web.workers.dev

Verification tools, which all run without a screen:

```sh
node scripts/run.ts --steps=3000   # headless sim: populations, ms/step, flocking metrics; --snap=... writes PNGs
node scripts/shot.ts --shots=3     # the real app in headless Chromium (real GPU): screenshots + perf JSON
node scripts/chase-test.ts         # how long predators take to catch a lone prey, across settings
```

`run.ts` accepts `--p.<param>=<value>` for any field in `src/sim/params.ts`. `shot.ts` accepts `--eval="<js>"`, run in the page through the `window.app` debug handle.

## Controls

| Input | Effect |
|---|---|
| Drag | Pull prey toward the cursor |
| `=` / `-` (hold) | Add / remove prey at the cursor (Shift: 10 per frame) |
| `2` / `1` (hold) | Add / remove predators at the cursor |
| `g` | Toggle the population graph |
| `v` | Toggle 1v1 / many-to-many predation |
| `space` / `r` | Pause / reset |
| Panel | Every model parameter, plus world size, threads, fps cap and drawing |

The HUD shows `fps/cap` and `load`, the share of each frame's time budget spent simulating and drawing. It turns orange with "sim can't keep up" when fps is below the cap at high load.

## The model

Each step: compute accelerations, clamp each agent's acceleration and speed to its own limits (drawn at birth), move, then apply births and deaths. The world wraps around at the edges.

- **Prey flocking** (within `Lv`): *alignment* (`Kv`) adds neighbours' velocities, weighted by 1/√d. *Cohesion/separation* (`Ks`, spacing `Ls`) pulls pairs together when farther apart than `Ls` and pushes them apart when closer. The total is averaged over a strided random sample of neighbours (default 16), which looks the same as using every neighbour and costs far less in dense flocks.
- **1v1 mode (default):** each predator accelerates toward its *nearest* prey (`K1·Kp/d^1.5`), and each prey away from its nearest predator (`K1prey·Kp/d^1.5`), at any range.
- **Many-to-many mode:** every predator–prey pair within `Lp` interacts. This mode tends to settle into a steady state instead of cycling.
- **Predation:** a predator within `Lk` of a prey eats it (at most one per step). Each kill gives `maxbirth` chances, each with probability `birthf`, of a new predator.
- **Predator deaths:** constant per-capita rate `drp`. Starvation emerges when births can't keep up.
- **Prey births:** logistic. Each prey breeds with probability `rs·(1 − N/K)` per step, so growth slows as the population nears the carrying capacity `K`. A hard cap exists only as a safety net.
- **Floors:** prey can't be eaten below `min prey`, and predators don't die below `min predators`, so neither population goes extinct.

## How it's fast

- A spatial hash grid, rebuilt every step by counting sort. Agents are re-sorted into grid order, so neighbours sit next to each other in memory.
- Neighbour sampling for flocking.
- Nearest-target search on two levels: a fine grid, plus one representative per occupied cell on a coarse grid for far targets.
- The force phase runs on Web Workers over shared memory. Threads claim small blocks from an atomic counter, so a slow thread doesn't stall the step.
- WebGL2 instanced triangles: drawing 50k agents takes about 0.3 ms.

Threads need cross-origin isolation, which means HTTPS plus the COOP/COEP headers. `public/_headers` sets them on Cloudflare (and would on Netlify). Without them the app runs on one thread.

See [PLAN.md](PLAN.md) for the design, measurements and deliberate deviations from the original.
