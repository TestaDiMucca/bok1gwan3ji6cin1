import type { MomentumTuning } from '#simulation/differentiation/momentum';

export const momentumTuning = {
  hitContact: 0.02,
  shutoutCommand: 0.02,
} satisfies MomentumTuning;
