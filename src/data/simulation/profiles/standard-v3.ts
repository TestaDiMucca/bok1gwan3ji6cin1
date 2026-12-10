import type { SimulationTuning } from '#simulation/models/tuning';
import { standardRangeFielding } from '#data/simulation/range-fielding';
import { standardV2 } from './standard-v2.ts';

/** Controls game probabilities and outcomes for games frozen to this profile. */
export const standardV3: SimulationTuning = {
  ...standardV2,
  fairBall: [
    ['groundout', 0.293],
    ['flyout', 0.371],
    ['single', 0.228],
    ['double', 0.06],
    ['triple', 0.005],
    ['homeRun', 0.043],
  ],
  v3: {
    range: standardRangeFielding,
    maxCommonDelta: 0.02,
    maxStealDelta: 0.05,
    maxRareOdds: 1.25,
    chaseReads: 0.018,
    commandMiss: 0.055,
    insideMissRate: 0.041,
    bodyEdge: 2.04,
    bodyHeight: 0.85,
    buntAttempt: 0.022,
    buntContact: 0.73,
    buntHit: 0.12,
    sacrificeAttempt: 0.89,
    stealSecond: { attempt: 0.055, safe: 0.75 },
    stealThird: { attempt: 0.029, safe: 0.78 },
  },
};
