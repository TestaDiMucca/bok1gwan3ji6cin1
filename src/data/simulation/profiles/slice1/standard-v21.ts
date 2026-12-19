import type { SimulationTuning } from '#simulation/models/tuning';
import { newQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { standardV20 } from './standard-v20.ts';

export const standardV21 = {
  ...standardV20,
  v3: { ...standardV20.v3, newQuirks: newQuirkTuning },
  managerQuirkTuning: { ...standardV20.managerQuirkTuning, carefulReliefPriority: true },
} satisfies SimulationTuning;
