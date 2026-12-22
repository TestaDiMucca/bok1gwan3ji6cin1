import { standardV25 } from './standard-v25.ts';
import { umpirePolicy } from '#data/simulation/umpire-policy';
import type { SimulationTuning } from '#simulation/models/tuning';

export const standardV26 = { ...standardV25, umpire: umpirePolicy } satisfies SimulationTuning;
