import type { SimulationTuning } from '#simulation/models/tuning';
import { managerGameDecisionTuning } from '#data/simulation/managers/strategy';
import { standardV14 } from './standard-v14.ts';

/** Adds bounded manager Leadership and live-decision effects to new game freezes. */
export const standardV15 = {
  ...standardV14,
  managerStrategy: {
    ...standardV14.managerStrategy,
    game: managerGameDecisionTuning,
  },
} satisfies SimulationTuning;
