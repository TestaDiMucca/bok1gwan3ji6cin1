import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV6 } from './standard-v6.ts';

export const standardV7 = {
  ...standardV6,
  staff: {
    ...standardV6.staff,
    substitutions: {
      battingPlatoon: 0.035,
      reliefPlatoon: 0.08,
      scarceCoverage: 0.08,
      offensiveDefenseCost: 0.16,
      defensiveBattingCost: 0.12,
      lengthFit: 0.7,
      shortOutingPitches: 16,
      longOutingPitches: 40,
    },
  },
} satisfies SimulationTuning;
