import type { TagUpTuning } from '#simulation/models/v3-tuning';

/** Controls tag-up attempts and outs; older frozen games omit this behavior. */
export const additionalTagUps: TagUpTuning = {
  minimumDepth: 0.62,
  attempt: 0.12,
  thrownOut: 0.04,
  maxAdjustment: 0.02,
  maxRareOdds: 1.25,
};
