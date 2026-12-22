import { standardV24 } from './standard-v24.ts';
import type { SimulationTuning } from '#simulation/models/tuning';

export const standardV25 = {
  ...standardV24,
  parkLayout: 1,
} satisfies SimulationTuning;
