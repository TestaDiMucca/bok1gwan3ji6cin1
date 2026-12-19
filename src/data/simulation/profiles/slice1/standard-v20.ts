import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV19 } from './standard-v19.ts';

export const standardV20 = {
  ...standardV19,
  lineup: {
    ...standardV19.lineup!,
    // Most managers bat the weakest non-DH hitter ninth. Other orders remain possible.
    weakestNonDhNinthChance: 0.85,
  },
  managerQuirkTuning: {
    ...standardV19.managerQuirkTuning,
    tinker: {
      ...standardV19.managerQuirkTuning.tinker,
      // Tinker managers usually bat the weakest hitter eighth, including a pitcher who bats.
      weakestEighthChance: 0.9,
    },
  },
} satisfies SimulationTuning;
