import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV9 } from './standard-v9.ts';

/** Controls rare event rates; league-wide calibration remains deferred to the slice wrap-up. */
export const standardV10 = {
  ...standardV9,
  v3: {
    ...standardV9.v3,
    incidents: {
      pickoffAttempt: 0.018,
      pickoffOut: 0.045,
      pickoffThrowError: 0.012,
      balk: 0.00012,
      delayedBalkChance: 0.2,
      wildPitch: 0.002,
      passedBall: 0.00035,
      wildPitchAirMailer: 0.5,
      offPositionMultiplier: 2,
      maxProbability: 0.2,
      uncaughtThirdEnabled: false,
      uncaughtThirdSafe: 0.45,
      looseAdvance: 0.75,
      looseExtraBase: 0.02,
      looseThrownOut: 0.015,
      doubleStealAttempt: 0.01,
    },
  },
} satisfies SimulationTuning;
