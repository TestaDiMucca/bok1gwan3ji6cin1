import { standardV26 } from './standard-v26.ts';
import type { SimulationTuning } from '#simulation/models/tuning';

export const standardV27 = {
  ...standardV26,
  v3: {
    ...standardV26.v3,
    knuckleball: {
      commandWeight: 0.2,
      specialistWeight: 0.15,
      variation: 0.35,
      contact: 0.12,
      power: 0.25,
    },
    incidents: {
      ...standardV26.v3.incidents,
      knuckleball: {
        // A high-quality pitch can double the baseline passed-ball risk.
        passedBallBoost: 1,
        // A top catcher removes most of the extra risk.
        catcherReduction: 0.7,
      },
    },
  },
  staff: {
    ...standardV26.staff,
    // A specialist uses 80% of normal workload on a knuckleball at full strength.
    knuckleballWorkload: 0.8,
  },
} satisfies SimulationTuning;
