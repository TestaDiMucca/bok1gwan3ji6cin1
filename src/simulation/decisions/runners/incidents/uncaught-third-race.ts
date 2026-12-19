import type { LineupPlayer } from '#models/exhibition';
import type { Random } from '#helpers/random';
import type { CatcherRaceTuning, UncaughtThirdRaceTuning } from '#simulation/models/v3-tuning';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { catcherThrowTiming } from './catcher-race.ts';

/** Recovery varies with the distance the loose ball travels and catcher handling. */
export function uncaughtThirdRecovery(
  failure: 'wildPitch' | 'passedBall',
  catcher: LineupPlayer | undefined,
  tuning: UncaughtThirdRaceTuning,
  random: Random,
) {
  const seconds =
    (failure === 'wildPitch' ? tuning.wildPitchRecoverySeconds : tuning.passedBallRecoverySeconds) +
    random() * tuning.recoverySpreadSeconds -
    boundedRating(catcher?.fieldingProfile?.handling) * tuning.recoverySkillSeconds;
  return Math.round(Math.max(0, seconds) * 1000);
}

/** Compare the batter and the recovered throw on the pitch reception clock. */
export function uncaughtThirdRace(
  failure: 'wildPitch' | 'passedBall',
  catcher: LineupPlayer | undefined,
  first: LineupPlayer | undefined,
  batter: LineupPlayer,
  tuning: UncaughtThirdRaceTuning,
  throwTuning: CatcherRaceTuning,
  random: Random,
) {
  const ms = (seconds: number) => Math.round(Math.max(0, seconds) * 1000);
  const recoveryMs = uncaughtThirdRecovery(failure, catcher, tuning, random);
  const { exchangeMs, flightMs, tagMs } = catcherThrowTiming(
    boundedRating(catcher?.fieldingProfile?.exchange),
    boundedRating(catcher?.fieldingProfile?.arm),
    boundedRating(first?.fieldingProfile?.handling),
    tuning.throwFirstSeconds,
    tuning.receiveFirstSeconds,
    false,
    throwTuning,
  );
  const runnerArrivalMs = ms(
    tuning.runnerFirstSeconds -
      boundedRating(batter.traits?.speed) * tuning.runnerSpeedSeconds +
      (random() * 2 - 1) * tuning.runnerJitterSeconds,
  );
  return {
    safe: runnerArrivalMs <= recoveryMs + exchangeMs + flightMs + tagMs,
    timing: { recoveryMs, race: { exchangeMs, flightMs, tagMs, runnerArrivalMs } },
  };
}
