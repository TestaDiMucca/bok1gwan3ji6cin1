import type { SimulationTuning } from '#simulation/models/tuning';

/** Controls game probabilities and outcomes for games frozen to this profile. */
export const standardV1: SimulationTuning = {
  pitching: {
    mix: { knuckleball: 0.8, fastball: 0.55, slider: 0.26, curveball: 0.24, changeup: 0.2 },
    zoneRate: 0.48,
    threeBallZoneBoost: 0.17,
    chaseWidth: 0.9,
    velocitySpread: 2,
  },
  batter: {
    zoneSwingRate: 0.67,
    chaseSwingRate: 0.28,
    twoStrikeSwingBoost: 0.11,
    zoneContactRate: 0.86,
    chaseContactRate: 0.54,
    contactByPitch: {
      knuckleball: -0.055,
      fastball: 0,
      slider: -0.07,
      curveball: -0.05,
      changeup: -0.04,
    },
    foulRate: 0.38,
  },
  fairBall: [
    ['groundout', 0.4],
    ['flyout', 0.27],
    ['single', 0.21],
    ['double', 0.07],
    ['triple', 0.009],
    ['homeRun', 0.041],
  ],
  fielding: { forceSecondRate: 0.4 },
  ratings: { batterContact: 0.15, pitcherWhiff: 0.12, batterPower: 0.55, pitcherGroundBall: 0.55 },
  contact: {
    profiles: {
      groundout: { angle: [-28, 9], distance: [0.24, 0.44] },
      flyout: { angle: [15, 66], distance: [0.62, 0.9] },
      single: { angle: [-16, 29], distance: [0.4, 0.7] },
      double: { angle: [4, 39], distance: [0.7, 0.92] },
      triple: { angle: [7, 37], distance: [0.83, 0.99] },
      homeRun: { angle: [21, 42], distance: [1.04, 1.17] },
    },
    lineDriveAngle: 10,
    flyBallAngle: 25,
    popupAngle: 50,
    popupRange: 0.48,
  },
};
