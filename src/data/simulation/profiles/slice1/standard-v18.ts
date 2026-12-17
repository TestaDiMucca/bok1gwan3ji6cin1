import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV17 } from './standard-v17.ts';
import { managerFormTuning } from '#data/simulation/managers/form';

export const standardV18 = {
  ...standardV17,
  managerStrategy: { ...standardV17.managerStrategy, form: managerFormTuning },
} satisfies SimulationTuning;
