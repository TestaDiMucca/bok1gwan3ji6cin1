import { gameModifierPolicy } from '#data/simulation/game-modifiers';
import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV7 } from './standard-v7.ts';

/** Controls game probabilities and outcomes for games frozen to this profile. */
export const standardV8 = {
  ...standardV7,
  gameModifiers: gameModifierPolicy,
  lineup: {
    ...standardV7.lineup,
    rest: {
      ...standardV7.lineup.rest,
      consecutiveStarts: 14,
      consecutiveFieldStarts: 12,
      consecutiveCatcherStarts: 3,
      catcherOuts: 84,
    },
    oppositeHandBonus: 0.019,
    minimumSeasonPA: 65,
    maximumSeasonWeight: 0.48,
    regulars: {
      performanceThreshold: 0.022,
      preferredStarterEdge: 0.005,
      secondRestMinimumLoad: 1.05,
      dhFieldStarts: 7,
    },
    rotation: {
      longOutingPitches: 30,
      minimumStartGap: 5,
      minimumStartHours: 120,
      minimumReliefGap: 2,
      minimumReliefHours: 42,
      protectNext: 2,
    },
  },
  staff: {
    ...standardV7.staff,
    substitutions: {
      ...standardV7.staff.substitutions,
      nonDh: {
        reliefPinchHitFromEnd: 3,
        reliefPinchHitMargin: 4,
        keepLongReliefBeforeLate: true,
        doubleSwitchMinimumDelay: 5,
        doubleSwitchMaximumValueDrop: 0.05,
        doubleSwitchMargin: 2,
        doubleSwitchBulkOnly: true,
      },
    },
  },
} satisfies SimulationTuning;
