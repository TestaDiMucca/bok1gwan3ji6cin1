import { managerStrategyTuning } from '#data/simulation/managers/strategy';
import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV12 } from './standard-v12.ts';

/** Enables frozen manager strategy and complete pregame lineup review. */
export const standardV13 = {
  ...standardV12,
  managerStrategy: managerStrategyTuning,
} satisfies SimulationTuning;
