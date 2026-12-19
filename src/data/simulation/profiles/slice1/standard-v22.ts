import type { SimulationTuning } from '#simulation/models/tuning';
import type { CatcherRaceTuning, UncaughtThirdRaceTuning } from '#simulation/models/v3-tuning';
import { standardV21 } from './standard-v21.ts';

// Times are in seconds from pitch reception. Skill values shift the relevant time.
const catcherRace: CatcherRaceTuning = {
  runnerSecondSeconds: 2.05,
  // A shorter lead-to-third time brings the success rate near the 2025 reference.
  runnerThirdSeconds: 1.74,
  // Faster runners and better jumps shorten the remaining run.
  runnerSpeedSeconds: 0.15,
  runnerReadSeconds: 0.09,
  // A quicker delivery gives the runner less time before reception.
  deliverySeconds: 0.13,
  // Vary the runner's jump by up to this many seconds in either direction.
  runnerJitterSeconds: 0.14,
  exchangeSeconds: 0.74,
  exchangeSkillSeconds: 0.12,
  wideExchangeSeconds: 0.1,
  flightSecondSeconds: 1.2,
  flightThirdSeconds: 0.9,
  armSeconds: 0.12,
  tagSeconds: 0.17,
  tagSkillSeconds: 0.04,
  // Catchers sometimes hold the ball when the runner has a clear lead.
  noThrowChance: 0.025,
  wideNoThrowChance: 0.12,
  clearLeadSeconds: 0.3,
};

// Recovery and arrival times are measured from pitch reception.
const uncaughtThirdRace: UncaughtThirdRaceTuning = {
  wildPitchRecoverySeconds: 1.15,
  passedBallRecoverySeconds: 0.35,
  recoverySpreadSeconds: 2,
  recoverySkillSeconds: 0.35,
  throwFirstSeconds: 0.85,
  receiveFirstSeconds: 0.08,
  runnerFirstSeconds: 4.3,
  runnerSpeedSeconds: 0.25,
  runnerJitterSeconds: 0.15,
};

export const standardV22 = {
  ...standardV21,
  v3: {
    ...standardV21.v3,
    catcherRace,
    uncaughtThirdRace,
    // Screened against 2025 steals and loose pitches with runners on base.
    stealSecond: { ...standardV21.v3.stealSecond, attempt: 0.05775 },
    stealThird: { ...standardV21.v3.stealThird, attempt: 0.03045 },
    incidents: {
      ...standardV21.v3.incidents,
      wildPitch: 0.0072,
      passedBall: 0.00175,
      uncaughtThirdEnabled: true,
    },
  },
} satisfies SimulationTuning;
