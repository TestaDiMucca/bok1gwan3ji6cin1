import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV15 } from './standard-v15.ts';
import { gameModifierPolicyV2 } from '#data/simulation/game-modifiers';
import { defaultManagerQuirkTuning } from '#data/simulation/managers/personalities';
import { parkFieldingTuning } from '#data/simulation/park-effects';
import { momentumTuning } from '#data/differentiation/momentum-tuning';

/** Advances forced runners on a groundout at first. */
export const standardV16 = {
  ...standardV15,
  advanced: { ...standardV15.advanced, advanceForcedRunnersOnGroundout: true },
  gameModifiers: gameModifierPolicyV2,
  managerQuirkTuning: defaultManagerQuirkTuning,
  staff: {
    ...standardV15.staff,
    emergencyPositionPlayerGroundBallTendency: -0.4,
    substitutions: {
      ...standardV15.staff.substitutions,
      nonDh: {
        ...standardV15.staff.substitutions?.nonDh,
        reliefPinchHitPreference: true,
        reliefPinchHitAdaptability: true,
      },
    },
  },
  v3: {
    ...standardV15.v3,
    range: { ...standardV15.v3.range, parkFielding: parkFieldingTuning },
    extendedQuirks: { ...standardV15.v3.extendedQuirks, momentum: momentumTuning },
    hothead: {
      // Sets the distance from the normalized strike-zone edge that can prompt an argument.
      edgeWidth: 0.1,
      // Sets the chance of ejection for each qualifying call.
      chance: 0.1,
    },
  },
} satisfies SimulationTuning;
