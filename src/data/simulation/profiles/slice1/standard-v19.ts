import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV18 } from './standard-v18.ts';

export const standardV19 = {
  ...standardV18,
  staff: {
    ...standardV18.staff,
    substitutions: {
      ...standardV18.staff.substitutions,
      // Continuous-order reserves are often pitchers, so conserve them for emergencies.
      continuousPinchHitScale: 0.1,
    },
  },
} satisfies SimulationTuning;
