import type { SimulationTuning } from '#simulation/models/tuning';
import {
  managerStrategyTuning,
  rotationStrategyTuning,
  fatigueConsequencesTuning,
  catcherGuidanceTuning,
} from '#data/simulation/managers/strategy';
import { standardV13 } from './standard-v13.ts';

/** Freezes optional rotation planning, fatigue consequences, and active catcher guidance. */
export const standardV14 = {
  ...standardV13,
  managerStrategy: { ...managerStrategyTuning, rotation: rotationStrategyTuning },
  staff: { ...standardV13.staff, fatigueConsequences: fatigueConsequencesTuning },
  catcher: catcherGuidanceTuning,
} satisfies SimulationTuning;
