export { standardV1 as exhibitionTuning } from '#data/simulation/profiles/standard-v1';
import { standardV5 } from '#data/simulation/profiles/standard-v5';

// The fixed demonstration game has no bench or bullpen and uses a steady command profile.
export const exhibitionCoverageTuning = {
  ...standardV5,
  staff: { ...standardV5.staff, scatterIncrease: 0 },
};
