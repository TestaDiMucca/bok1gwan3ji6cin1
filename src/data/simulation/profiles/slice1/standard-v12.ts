import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV11 } from './standard-v11.ts';

/** Controls shaken composure chance and effect; league calibration remains deferred. */
export const standardV12 = {
  ...standardV11,
  v3: {
    ...standardV11.v3,
    composure: { recoveryChance: 0.25, shakenChance: 0.25, shakenMagnitude: 0.09 },
  },
} satisfies SimulationTuning;
