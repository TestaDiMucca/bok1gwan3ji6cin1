import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV8 } from './standard-v8.ts';

/** Opt-in candidate until the slice 7.75 full-season calibration/release pass. */
export const differentiationV1 = {
  ...standardV8,
  differentiation: { modifiers: true, quirks: true },
} as const satisfies SimulationTuning;
