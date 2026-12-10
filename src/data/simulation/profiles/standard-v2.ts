import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV1 } from './standard-v1.ts';

/** Controls game probabilities and outcomes for games frozen to this profile. */
export const standardV2: SimulationTuning = {
  ...standardV1,
  pitching: { ...standardV1.pitching, zoneRate: 0.49, threeBallZoneBoost: 0.09 },
  batter: {
    ...standardV1.batter,
    chaseSwingRate: 0.26,
    zoneContactRate: 0.85,
    chaseContactRate: 0.58,
    foulRate: 0.45,
  },
  fairBall: [
    ['groundout', 0.302],
    ['flyout', 0.37],
    ['single', 0.217],
    ['double', 0.062],
    ['triple', 0.005],
    ['homeRun', 0.044],
  ],
  advanced: {
    doublePlay: 0.32,
    forceAtSecond: 0.24,
    forceAtThird: 0.22,
    forceAtHome: 0.35,
    advancingGroundout: 0.46,
    scoreFromSecondOnSingle: 0.72,
    firstToThirdOnSingle: 0.27,
    scoreFromFirstOnDouble: 0.55,
    outfieldAssist: 0.035,
    extraBaseTwoOutBoost: 0.13,
  },
};
