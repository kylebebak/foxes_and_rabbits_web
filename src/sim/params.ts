/**
 * Simulation parameters. Names in brackets are the original Processing variable names
 * (see foxes_and_rabbits_controls.pde / README.md). Distances are in world px, speeds in px/step,
 * accelerations in px/step², probabilities per agent per step.
 */
export interface Params {
  worldWidthPx: number;
  worldHeightPx: number;

  // Prey flocking
  flockRadiusPx: number; // [Lv] neighbours closer than this interact
  alignStrength: number; // [Kv] steer toward neighbours' velocity
  spacingPx: number; // [Ls] preferred spacing: attract beyond, repel within
  spacingStrength: number; // [Ks]
  /** Max neighbours sampled per prey per step (0 = exact, consider every neighbour in range). */
  neighbourSampleCount: number;

  // Predator-prey interaction
  /** 1v1 only: brakes predators' sideways velocity relative to their target (0 = original behaviour). */
  predTurnDamping: number;
  oneVsOne: boolean; // [toggle1v1] predators chase nearest prey, prey flee nearest predator
  interactStrength: number; // [Kp] base strength
  chaseGain: number; // [K1] 1v1 predator chase multiplier
  fleeGain: number; // [K1prey] 1v1 prey flee multiplier
  interactRadiusPx: number; // [Lp] range in many-to-many mode
  killRadiusPx: number; // [Lk]

  // Mouse attraction of prey
  mouseRadiusPx: number; // [Lm]
  mouseStrength: number; // [Km]

  // Population dynamics
  predBirthChance: number; // [birthf] per birth attempt after a kill
  predBirthAttempts: number; // [maxbirth]
  preyBirthChance: number; // [rs]
  predDeathChance: number; // [drp]
  minPrey: number; // [minswarm] prey are not eaten below this
  minPred: number; // [minpred] predators don't die below this
  maxPrey: number; // [maxswarm] hard cap
  maxPred: number;
  /** Logistic carrying capacity for prey births (0 = off, only the hard cap applies). */
  preyCarryingCapacity: number;

  // Per-agent speed/acceleration ranges, sampled at birth
  preySpeedMin: number; // [vmi]
  preySpeedMax: number; // [vma]
  preyAccelMin: number; // [dvmi]
  preyAccelMax: number; // [dvma]
  predSpeedMin: number; // [vpmi]
  predSpeedMax: number; // [vpma]
  predAccelMin: number; // [dvpmi]
  predAccelMax: number; // [dvpma]
}

/** Original sketch defaults, except for world size and population limits. */
export function defaultParams(): Params {
  return {
    worldWidthPx: 1000,
    worldHeightPx: 500,

    flockRadiusPx: 75,
    alignStrength: 0.4,
    spacingPx: 25,
    spacingStrength: 0.6,
    neighbourSampleCount: 16,

    predTurnDamping: 0,
    oneVsOne: true,
    interactStrength: 5.5,
    chaseGain: 10,
    fleeGain: 20,
    interactRadiusPx: 125,
    killRadiusPx: 4.5,

    mouseRadiusPx: 200,
    mouseStrength: 10,

    predBirthChance: 0.8,
    predBirthAttempts: 1,
    preyBirthChance: 0.015,
    predDeathChance: 0.0175,
    minPrey: 25,
    minPred: 15,
    maxPrey: 500,
    maxPred: 100_000,
    preyCarryingCapacity: 0,

    preySpeedMin: 5.5,
    preySpeedMax: 6.5,
    preyAccelMin: 1.25,
    preyAccelMax: 1.75,
    predSpeedMin: 5,
    predSpeedMax: 10,
    predAccelMin: 1,
    predAccelMax: 2,
  };
}
