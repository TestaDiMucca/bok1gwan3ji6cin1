import type { Random } from '#helpers/random';
import type { CatcherRaceTuning } from '#simulation/models/v3-tuning';

export interface StealRaceInputs {
  readonly speed: number;
  readonly reads: number;
  readonly delivery: number;
  readonly windup: number;
  readonly exchange: number;
  readonly arm: number;
  readonly receiver: number;
}

/** Convert a catcher transfer and throw to milliseconds. */
export function catcherThrowTiming(
  exchange: number,
  arm: number,
  receiver: number,
  flightSeconds: number,
  tagSeconds: number,
  wide: boolean,
  tuning: CatcherRaceTuning,
) {
  const ms = (seconds: number) => Math.round(Math.max(0, seconds) * 1000);
  return {
    exchangeMs: ms(
      tuning.exchangeSeconds -
        exchange * tuning.exchangeSkillSeconds +
        (wide ? tuning.wideExchangeSeconds : 0),
    ),
    flightMs: ms(flightSeconds - arm * tuning.armSeconds),
    tagMs: ms(tagSeconds - receiver * tuning.tagSkillSeconds),
  };
}

/** Compare arrivals on the same clock, starting at pitch reception. */
export function catcherRace(
  from: 1 | 2,
  wide: boolean,
  inputs: StealRaceInputs,
  tuning: CatcherRaceTuning,
  random: Random,
  leadMs = 0,
  outOnTie = false,
) {
  const ms = (seconds: number) => Math.round(Math.max(0, seconds) * 1000);
  const runnerArrivalMs = ms(
    (from === 1 ? tuning.runnerSecondSeconds : tuning.runnerThirdSeconds) -
      inputs.speed * tuning.runnerSpeedSeconds -
      inputs.reads * tuning.runnerReadSeconds +
      (inputs.delivery - inputs.windup) * tuning.deliverySeconds +
      (random() * 2 - 1) * tuning.runnerJitterSeconds -
      Math.max(0, leadMs) / 1000,
  );
  const { exchangeMs, flightMs, tagMs } = catcherThrowTiming(
    inputs.exchange,
    inputs.arm,
    inputs.receiver,
    from === 1 ? tuning.flightSecondSeconds : tuning.flightThirdSeconds,
    tuning.tagSeconds,
    wide,
    tuning,
  );
  const tagArrival = exchangeMs + flightMs + tagMs;
  const lead = tagArrival - runnerArrivalMs;
  const noThrow =
    lead > 0 &&
    random() <
      tuning.noThrowChance +
        (wide ? tuning.wideNoThrowChance : 0) +
        (lead >= tuning.clearLeadSeconds * 1000 ? tuning.noThrowChance : 0);
  return {
    caught:
      !noThrow && (tagArrival < runnerArrivalMs || (outOnTie && tagArrival === runnerArrivalMs)),
    thrown: !noThrow,
    timing: { runnerArrivalMs, exchangeMs, flightMs, tagMs },
  };
}
