import type { TagUpTuning } from '#simulation/models/v3-tuning';

/** Candidate values for the new behavior; older frozen games omit it. */
export const additionalTagUps: TagUpTuning = {
  minimumDepth: 0.62,
  attempt: 0.12,
  thrownOut: 0.04,
  maxAdjustment: 0.02,
  maxRareOdds: 1.25,
};
