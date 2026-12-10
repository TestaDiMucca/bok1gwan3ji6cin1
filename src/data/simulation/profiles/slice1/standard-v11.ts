import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV10 } from './standard-v10.ts';

/** Controls intentional-walk decisions; full calibration remains deferred. */
export const standardV11 = {
  ...standardV10,
  v3: {
    ...standardV10.v3,
    extendedQuirks: { ...standardV10.v3.extendedQuirks, homesick: true },
    intentionalWalk: {
      minimumInning: 7,
      maximumMargin: 3,
      minimumAdvantage: 0.08,
      probability: 0.2,
      carefulBonus: 0.5,
    },
  },
} satisfies SimulationTuning;
