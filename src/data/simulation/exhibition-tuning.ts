export { standardV1 as exhibitionTuning } from '#data/simulation/profiles/standard-v1';
import { standardV9 } from '#data/simulation/profiles/slice1/standard-v9';
import { standardV5 } from '#data/simulation/profiles/standard-v5';

// The fixed demonstration game has no bench or bullpen and uses a steady command profile.
export const exhibitionCoverageTuning = {
  ...standardV5,
  advanced: { ...standardV5.advanced!, triplePlay: standardV9.advanced.triplePlay },
  v3: {
    ...standardV5.v3!,
    additionalTagUps: standardV9.v3.additionalTagUps,
    caughtFoulRate: standardV9.v3.caughtFoulRate,
    infieldFly: standardV9.v3.infieldFly,
  },
  staff: { ...standardV5.staff, scatterIncrease: 0 },
};
