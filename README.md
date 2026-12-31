# Foxes and Rabbits (web)

A browser simulation that combines **flocking** (boids-style swarming) with **predator–prey population dynamics** (Lotka–Volterra). Prey (white, "rabbits") flock and breed. Predators (red, "foxes") chase prey, eat them, reproduce when they eat, and die off at a constant rate. The populations cycle instead of settling down: prey boom, predators boom on the surplus, prey crash, predators starve, repeat.

It's a TypeScript + WebGL2 port of a Processing sketch from about 2006, and it runs tens of thousands of agents in real time (capped at 30 fps by default, which is easier to watch; it can go well past 50).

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
- The 3×3 block of cells to search is worked out once per cell, not once per prey.
- Nearest-target search on two levels: a fine grid, plus one representative per occupied cell on a coarse grid for far targets. The search skips cells that are too far away to beat the best target so far.
- Crowded cells (over 32 agents) are split into sub-cells of about 4 agents each. Without this, step time jumps when a predator swarm meets a dense flock, because every agent scans the whole crowd around it. That looks like a leak, but it follows crowding, not running time, and goes away when the crowd does.
- The kill check only looks at cells within the kill radius, usually one or two instead of nine.
- The force phase runs on Web Workers over shared memory (see below).
- WebGL2 instanced triangles: drawing 50k agents takes about 0.3 ms.
- **Lesson: call `requestAnimationFrame` first, not after an async step.** The loop used to ask for the next frame only once the step was done, so any delay in the browser's callback was added to the step time. After thousands of steps in Firefox, fps fell to 17–27 while `load` was as low as 11%. If fps drops and `load` is low, look at the frame loop, not the sim. The HUD's `browser` figure shows how often the browser calls back.

## Threads and shared memory

- All per-agent arrays live in `SharedArrayBuffer`s, so workers read and write the same memory with no copying.
- Each step, the main thread rebuilds the grids. Then every thread, the main one included, claims small blocks of agents from an atomic counter. Each block writes only its own agents' accelerations, so no locks are needed.
- The default is min(4, cores/2 − 1) workers plus the main thread, which leaves cores free for the browser and OS.
- `SharedArrayBuffer` only works on *cross-origin isolated* pages, a browser defence against the Spectre attacks. That requires HTTPS plus two headers:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The dev server sends them from `vite.config.ts`, and Cloudflare sends them from `public/_header. Without them the app runs on one thread.

## Other things worth knowing

- The fps cap (default 30) also sets sim speed, since each frame advances `steps / frame` steps. The HUD's `load` shows how much of the frame budget the sim and drawing use.
- `f` toggles fullscreen, using the [Fullscreen API](https://developer.mozilla.org/en-US/docs/Web/API/Fullscreen_API). `h` hides all UI; a hint brings it back.
- Every reset draws a new 128-bit random seed, so in practice no two runs are the same. To replay a run, turn on `lock seed` and reset, or type a seed (any text works). For the same run every time, the world size and settings must match too, and you can't touch the mouse or keys that add or remove agents. The number of threads doesn't matter: work is always split into the same 64 blocks, each with its own random stream.
- Headless runs use seed `1` unless given `--seed=...`, so they repeat exactly. Node runs the same TypeScript as the browser, so headless runs exercise the same sim code.
- `window.app` exposes the sim, settings and perf for debugging. `scripts/shot.ts` drives the app through it.

See [PLAN.md](PLAN.md) for the design, measurements, etc.
