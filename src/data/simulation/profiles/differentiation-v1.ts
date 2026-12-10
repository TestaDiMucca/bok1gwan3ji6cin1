import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV8 } from './standard-v8.ts';

/** Enables rare modifiers and player quirks; keep opt-in until the calibration release pass. */
export const differentiationV1 = {
  ...standardV8,
  differentiation: { modifiers: true, quirks: true },
} as const satisfies SimulationTuning;
