import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV4 } from './standard-v4.ts';

/** Controls game probabilities and outcomes for games frozen to this profile. */
export const standardV5 = {
  ...standardV4,
  staff: {
    budgets: { starter: [88, 8], long: [38, 7], short: [20, 5] },
    fatigueStart: 0.7,
    fatigueSpan: 0.6,
    scatterIncrease: 0.15,
    commandWindow: 14,
    commandMissThreshold: 0.85,
    recentPitchCost: 0.08,
    maxRecentCost: 5,
    manager: {
      version: 1,
      fatigue: 0.87,
      command: 0.35,
      exposure: 0.16,
      leverage: 0.12,
      preservation: 0.12,
      benchDepth: 0.05,
      hookThreshold: 0.43,
      pinchHitThreshold: 0.23,
      pinchRunThreshold: 0.35,
      defenseThreshold: 0.43,
    },
  },
} satisfies SimulationTuning;
