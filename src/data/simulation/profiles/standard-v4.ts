import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV3 } from './standard-v3.ts';

/** Controls game probabilities and outcomes for games frozen to this profile. */
export const standardV4: SimulationTuning = {
  ...standardV3,
  // 2019 MLB pitchers batted .128/.159/.163 with a 43.5% strikeout rate.
  // With non-DH Continental rosters seeded at 2019, games 4000–4899 gave
  // .129/.160/.157 and 44.1% strikeouts. Fresh games 31000–32999 gave .132/.163/.168 and 42.3%.
  pitcherBatting: {
    batting: {
      zoneContactRate: 0.59,
      chaseContactRate: 0.295,
      zoneSwingRate: 0.65,
      chaseSwingRate: 0.33,
    },
    zoneRateBoost: 0.115,
    buntAttemptScale: 28,
    fairBall: [
      ['groundout', 0.35],
      ['flyout', 0.401],
      ['single', 0.205],
      ['double', 0.033],
      ['triple', 0.002],
      ['homeRun', 0.009],
    ],
  },
};
