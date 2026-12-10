import type { ContactPhysicsTuning, PitchMatchupTuning } from '#simulation/models/contact-physics';

// Controls how pitch traits and batter coverage affect swing and contact rates.
export const pitchMatchup: PitchMatchupTuning = {
  platoonContact: 0.012,
  coverageContact: 0.018,
  coverageSwing: 0.008,
  velocityContactPerMph: 0.0015,
  velocitySwingPerMph: 0.0004,
  velocityWindow: 12,
  referenceVelocity: { fastball: 93, slider: 85, curveball: 78, changeup: 84, knuckleball: 72 },
};

// Controls batted-ball speed, distance, and extra-base outcomes.
export const contactPhysics: ContactPhysicsTuning = {
  referenceExitSpeed: 88,
  exitSpeedSpread: 18,
  powerEffect: 5,
  minimumExitSpeed: 55,
  minimumHomeRunExitSpeed: 95,
  maximumExitSpeed: 115,
  distancePerMph: 0.003,
  groundTimePerMph: 0.006,
  extraBaseRaceChance: 0.12,
};

// Controls timing and outcomes for force plays.
export const forceRace = {
  reactionMs: 220,
  fieldingSpeed: 0.099,
  speedEffect: 0.12,
  pickupMs: 360,
  throwSpeed: 0.415,
  armEffect: 0.1,
  relayExchangeMs: 360,
  runnerMs: 4220,
  raceSpreadMs: 350,
};
