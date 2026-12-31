# Plan: browser port of foxes_and_rabbits_controls

## Goals

- Port the main sketch in https://github.com/kylebebak/foxes_and_rabbits to a browser app that runs smoothly (30–60 fps) with **as many agents as possible**.
- Keep it **faithful** to the flocking and predator–prey rules (see README.md), and high-fidelity at large populations. Cycle periods and other dynamics are allowed to differ at scale. That's expected and fine.
- Keep **live-tunable parameters** and the **population graph**, which makes the dynamics easy to see.
- Approximations are fine where they look the same: grid neighbour search, neighbour sampling or caps.
- Claude must be able to **verify the work itself** without screen recording: a headless sim core, introspectable state, metrics, benchmarks and snapshots.

## Where the time goes in the original

The bottleneck is computation, not rendering:

- Prey↔prey flocking is all-pairs, O(n²): about 12M pair checks per frame at 5k prey.
- The nearest-predator and nearest-prey searches are O(prey × predators).
- Every birth or death reallocates every array, which costs O(n) per event.

Drawing lots of triangles is cheap if it's done right.

## Algorithmic fixes

- **Spatial hash grid.** Cell size equals the interaction radius (`Lv`), so each agent checks only the 3×3 block of cells around it. The torus wrap is easy to handle on a grid. The same grid serves the kill check and the nearest-neighbour searches (as an expanding ring search). This is exact for the current rules, because agents beyond `Lv` already have no effect.
- **Neighbour cap or sample.** Alignment and cohesion are averages, so sampling about 20–30 neighbours gives nearly the same result. Separation is driven by the one or two *closest* neighbours, which a random sample can miss. So always include the agent's own cell (or its nearest few) and sample or cap the rest. Precedent: real starlings respond to about 7 nearest neighbours regardless of density ("topological interaction"), so a cap is arguably more realistic.
- **Per-cell aggregates** (count, mean velocity, centroid): far or dense cells contribute as one pseudo-agent, which keeps the cost per agent constant even at extreme density. Use this only if it's needed.
- **Struct-of-arrays typed arrays**, preallocated to a capacity, with **swap-remove** on death. Births and deaths become O(1).
- **Carrying capacity (optional) instead of a hard cap**, like the `lotka_volterra` sketch. A hard cap clips the prey peaks.

## Technology

- **Sim core: TypeScript**, kept pure and with no rendering code in it. JS JIT on typed arrays runs within about 1.5–2× of wasm, and the algorithm is the big win. If profiling says it's needed, port the core to Rust → wasm (SIMD, threads). Past about 100k agents, use WebGPU compute shaders, which are now supported in all major browsers. Births and deaths are the fiddly part on the GPU.
- **Rendering: WebGL2 instanced triangles**, one draw call for hundreds of thousands of agents. The population graph goes on a 2D canvas overlay.
- **Controls: lil-gui**, a small, well-maintained slider panel.
- **Build: Vite.**
- The sim can move into a **Web Worker** and/or run several sim steps per rendered frame, if needed.

## Verification

- **Headless runs in Node:** the same sim core, with a seeded RNG for deterministic runs. Logs population time series and metrics: local polarization, nearest-neighbour distance and cycle stats.
- **Benchmarks:** ms per step at 1k / 5k / 20k / 100k agents, so every optimization is measured. Compare exact search against capped or sampled search on both the metrics and the timing.
- **Snapshots:** a tiny rasterizer writes PNGs of the sim state from Node. Headless-Chrome (Playwright) screenshots of the real app come later.

## Layout

```
  src/sim/       pure sim core (params, rng, grid, step, metrics)
  src/render/    WebGL2 agent renderer, population graph
  src/main.ts    app wiring: GUI, input, loop
  scripts/       headless run / bench / snapshot (node runs .ts directly)
```

## Status

- [x] Sim core with grid + headless runner + benchmark (`src/sim`, `node scripts/run.ts`)
- [x] PNG snapshots (`--snap=...`)
- [x] WebGL2 renderer, graph, GUI, input (`npm run dev`)
- [x] Browser screenshots (`node scripts/shot.ts`, headless Chromium on the real GPU)
- [x] Multi-threaded force phase (Web Workers + SharedArrayBuffer)
- [x] Large-N look: triangles shrink with world scale (`shrink with world`, size × (1.6/scale)^0.85), predators drawn on top with a 5 px minimum. 50k prey now show stream/curl structure instead of solid white.
- [x] Prey growth is logistic by default: birth chance × (1 − N/K), with capacity K = 5000 in the app. The hard cap (100k) is only a safety net. Boom-and-bust cycles survive, with rounded peaks below K instead of a flat ceiling.
- [x] Frame rate capped at 60 fps (`max fps` slider). Sim speed is tied to frames, so 120 Hz displays were running the sim twice as fast.
- [x] Dynamic work split. Threads claim small blocks from a shared atomic counter (`forcePool.ts`) instead of getting fixed shares, so a descheduled thread no longer stalls every step. The default is now min(4, cores/2 − 1) workers, leaving cores for the browser and OS. This followed a report of 24 ms steps on 7 threads after a pause; it doesn't reproduce headless (4 minutes, flat memory), so the suspected cause is OS scheduling. Fewer threads cost little: 50k prey take 11 ms on 5 threads vs 9.4 ms on 8.
- [x] Defaults: world scale 2.5, capacity 40000, max fps 30 (slider 30–120). The HUD shows `fps/cap` and `load` (sim+draw time as a share of the frame budget); it turns orange with "sim can't keep up" when fps is under the cap at more than 80% load.
- [x] Predator acceleration 2–3 (original 1–2). Turn radius is about speed²/accel, and fast predators were orbiting dodging prey. In `scripts/chase-test.ts` (3 predators vs 1 prey, 200 seeds), chases that never end in 3000 steps drop from 12/200 to 1/200. In the big world, the original acceleration lets predators barely outbreed their death rate (no cycles); 2–3 restores cycles. An optional sideways-velocity brake, `predTurnDamping`, defaults to 0.
- [x] Many-to-many mode at scale settles to a steady state (about 5000 prey / 2100 predators) instead of cycling, and costs about 5 ms/step serially (not threaded).
- [x] Deployed to Cloudflare at https://foxes-and-rabbits.foxes-and-rabbits-web.workers.dev with `npm run deploy` (`wrangler deploy`). Wrangler converted the project from Pages to Workers static assets: `wrangler.jsonc` plus `@cloudflare/vite-plugin` in `vite.config.ts`. `public/_headers` still applies. Checked live: COOP/COEP served, `crossOriginIsolated` true, 4 threads, 30 fps. A brand-new workers.dev subdomain took about 3 minutes to get a TLS certificate.
- [x] Random 128-bit seed (sfc32) on every reset, with `lock seed` to replay. The seed used to be fixed at 1, so every run was the same.
- [x] Slowdown during long runs, part 1: spikes in step time from crowding, not a leak. Fixed by splitting crowded cells (`Grid.subdivide`), skipping cells that are too far away, and a tighter kill check. On 4 threads, 13.5k prey + 17.6k predators went from 17.3 to 9.9 ms per step in Chromium and from 18.5 to about 11 ms in Firefox. In Firefox, the same crowds took as long after 6,000+ steps as in a fresh page.
- [x] Slowdown during long runs, part 2, the main one: Firefox fell to 17–27 fps with little load, about 33 ms per frame unaccounted for. The frame loop requested the next frame only after the async step. Simulating a 33 ms callback delay gave nearly the same fps as the reports; requesting first fixed it (13k+ steps at 30 fps in Firefox, callbacks at 120 Hz). Why Firefox's callbacks became slow with the old loop is not known.

## Findings so far

- **Neighbour sampling is faithful.** With flocking only (8k prey), sample sizes of 8, 16, 32, 64 and exact gave the same local polarization (0.97–0.99), nearest-neighbour distance (5–6 px) and visual structure. The cost stays flat as flocks condense, while exact search grows to 3–5× slower. Default: 16.
- **Nearest-neighbour search was the second bottleneck.** Dense flocks made 75 px cells expensive to scan, and sparse targets made predators crawl through empty cells. Fix (`nearest.ts`): fine 24 px grids, plus one representative per occupied cell on a coarse grid. A search of the representatives first bounds the exact fine search. Far targets use the nearest representative (error ≤ 1 fine cell).
- **Sorting agents by cell** each step (counting sort, O(n)) keeps neighbour reads cache-friendly.
- **Rendering is negligible:** about 0.2 ms for 50k triangles in one instanced draw call.
- **Measured** (M1 Pro, Chromium, 7 threads): 20k prey + 4k predators run at about 6 ms per step. 50k prey + 7k predators run at 11–17 ms per step, 56–60 fps.
- **Deliberate deviations from the original:**
  - Kills and nearest searches respect the torus wrap.
  - Predator deaths remove random individuals, not the oldest.
  - The predator floor is enforced per death.
  - The flocking sum is divided by the total neighbour count. The original divides by the "later index" count, an artefact of its pairwise loop.
  - 1v1 flee is still divided by the neighbour count, as in the original, but that count is the *sampled* count. So the dilution is bounded and dense flocks still react to predators.
