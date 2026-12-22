import type { Random } from '#helpers/random';
import type {
  ExhibitionTeam,
  FieldingPosition,
  LineupPlayer,
  ThrowingHand,
} from '#models/exhibition';
import type { DefensiveTouch, Pitch, RunnerPlayEvent } from '#models/game-result';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import type { GameState } from '#simulation/rules/game-flow';
import type { Bases } from '#simulation/rules/play-resolution';
import {
  boundedRating,
  shiftProbability,
  shiftRareOdds,
} from '#simulation/decisions/pitch-contact/ratings';
import {
  managerStealAdjustment,
  managerStealAttemptMultiplier,
} from '#simulation/decisions/managers/personalities/policy';
import { fielderAt } from '#simulation/rules/assignments';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { catcherRace, type StealRaceInputs } from './runners/incidents/catcher-race.ts';
import { assignedReceiver } from './defense/fielding.ts';
import { baseCall, type UmpireRace } from '#simulation/decisions/umpires/calls';

/** Apply a tag ruling only when a throw and a timed tag attempt exist. */
export function adjudicateSteal(
  steal: RunnerPlayEvent,
  race?: UmpireRace,
  defense?: ExhibitionTeam,
): RunnerPlayEvent {
  const timing = steal.timing;
  if (!race?.policy.baseCalls || !steal.thrown || !timing) return steal;
  const receiver = steal.defense.find(
    (touch) => touch.at.kind === 'base' && touch.at.base === steal.to,
  );
  const call = baseCall(
    steal.to,
    steal.runnerId,
    timing.runnerArrivalMs,
    timing.exchangeMs + timing.flightMs + timing.tagMs,
    race,
    receiver && defense ? fielderAt(defense, receiver.fielder)?.id : undefined,
  );
  const caught = call.ruling === 'out';
  return {
    ...steal,
    umpireCall: call,
    outcome: caught ? 'caughtStealing' : 'stolenBase',
    defense: steal.defense.map((touch) =>
      touch.at.kind === 'base' && touch.at.base === steal.to
        ? { ...touch, retires: caught ? steal.runnerId : undefined }
        : touch,
    ),
  };
}

interface StealIntent {
  readonly runnerId: string;
  readonly from: 1 | 2;
  readonly to: 2 | 3;
  readonly baseline: number;
  readonly ratingDelta: number;
  readonly windup?: number;
  readonly leadMs?: number;
  readonly receiver?: FieldingPosition;
  readonly race?: Omit<StealRaceInputs, 'receiver'> & {
    readonly receivers: Readonly<Record<'3B' | 'SS' | '2B', number>>;
  };
}

export function chooseSteal(
  state: GameState,
  offense: ExhibitionTeam,
  defense: ExhibitionTeam,
  tuning: V3Tuning,
  random: Random,
  quirksEnabled = false,
): StealIntent | undefined {
  const opportunity = eligibleStealRunner(state.bases);
  if (!opportunity) return undefined;
  const { from, runnerId } = opportunity;
  const runner = offense.lineup.find(({ id }) => id === runnerId);
  if (!runner) return undefined;
  const ratingDelta = stealDelta(runner, defense);
  const ratingIntent = boundedRating(
    0.72 * boundedRating(runner.traits?.riskAppetite) +
      5.6 * ratingDelta +
      (offense.managerAbsent
        ? 0
        : managerStealAdjustment(offense.managerQuirks, offense.managerPersonalityPolicy)),
  );
  const rates = from === 1 ? tuning.stealSecond : tuning.stealThird;
  const scoreGap =
    state.runs[state.batting] - state.runs[state.batting === 'away' ? 'home' : 'away'];
  const urgency = Math.abs(scoreGap) >= 4 ? 0.44 : from === 2 && state.outs === 2 ? 0.6 : 1;
  const multiplier = managerStealAttemptMultiplier(offense);
  const baseline = rates.attempt * urgency;
  const windup =
    quirksEnabled && tuning.newQuirks ? quirkStrength(defense.startingPitcher, 'longWindup') : 0;
  const attempt = Math.min(
    1,
    baseline * multiplier * (1 + windup * (tuning.newQuirks?.windupAttempts ?? 0)),
  );
  if (random() >= shiftRareOdds(attempt, ratingIntent, tuning.maxRareOdds)) return undefined;
  if (!tuning.catcherRace)
    return { ...opportunity, baseline: rates.safe, ratingDelta, ...(windup && { windup }) };
  return {
    ...opportunity,
    baseline: rates.safe,
    ratingDelta,
    ...(windup && { windup }),
    ...plannedRace(runner, defense, windup, opportunity.to),
  };
}

function plannedRace(runner: LineupPlayer, defense: ExhibitionTeam, windup: number, to: 2 | 3) {
  const receiver = assignedReceiver(to, 'C', defense.defensivePlan?.coverage);
  return { race: stealRaceInputs(runner, defense, windup), ...(receiver && { receiver }) };
}

/** Build one runner intent for a coordinated play without a second attempt roll. */
export function plannedSteal(
  state: GameState,
  offense: ExhibitionTeam,
  defense: ExhibitionTeam,
  tuning: V3Tuning,
  leadMs = 0,
  quirksEnabled = false,
) {
  const opportunity = eligibleStealRunner(state.bases);
  if (!opportunity) return;
  const runner = offense.lineup.find(({ id }) => id === opportunity.runnerId);
  if (!runner) return;
  const rates = opportunity.from === 1 ? tuning.stealSecond : tuning.stealThird;
  const windup =
    quirksEnabled && tuning.newQuirks ? quirkStrength(defense.startingPitcher, 'longWindup') : 0;
  const receiver = assignedReceiver(opportunity.to, 'C', defense.defensivePlan?.coverage);
  return {
    ...opportunity,
    baseline: rates.safe,
    ratingDelta: stealDelta(runner, defense),
    ...(leadMs > 0 && { leadMs }),
    ...(windup && { windup }),
    ...(tuning.catcherRace && { race: stealRaceInputs(runner, defense, windup) }),
    ...(receiver && { receiver }),
  };
}

function stealRaceInputs(runner: LineupPlayer, defense: ExhibitionTeam, windup: number) {
  const catcher = fielderAt(defense, 'C');
  const handling = (position: '3B' | 'SS' | '2B') =>
    boundedRating(fielderAt(defense, position)?.fieldingProfile?.handling);
  return {
    speed: boundedRating(runner.traits?.speed),
    reads: boundedRating(runner.traits?.reads),
    delivery: boundedRating(defense.startingPitcher.pitchingProfile?.delivery),
    windup,
    exchange: boundedRating(catcher?.fieldingProfile?.exchange),
    arm: boundedRating(catcher?.fieldingProfile?.arm),
    receivers: { '3B': handling('3B'), SS: handling('SS'), '2B': handling('2B') },
  };
}

export function eligibleStealRunner([first, second, third]: Bases):
  Pick<StealIntent, 'runnerId' | 'from' | 'to'> | undefined {
  if (second && !third) return { runnerId: second, from: 2, to: 3 };
  if (first && !second) return { runnerId: first, from: 1, to: 2 };
  return undefined;
}

function stealDelta(runner: LineupPlayer, defense: ExhibitionTeam) {
  const catchSkill = catcherRating(fielderAt(defense, 'C'));
  const delivery = boundedRating(defense.startingPitcher.pitchingProfile?.delivery);
  const speed = boundedRating(runner.traits?.speed);
  const jump = boundedRating(runner.traits?.reads);
  return 0.029 * speed + 0.014 * jump - 0.021 * delivery - 0.022 * catchSkill;
}

export function resolveSteal(
  intent: StealIntent,
  pitch: Pitch,
  hand: ThrowingHand,
  state: GameState,
  afterPlateAppearances: number,
  tuning: V3Tuning,
  random: Random,
): RunnerPlayEvent {
  const wide = Math.abs(pitch.x) > 1.45 || Math.abs(pitch.y) > 1.48;
  const receiver =
    intent.receiver === '3B' || intent.receiver === 'SS' || intent.receiver === '2B'
      ? intent.receiver
      : intent.to === 3
        ? '3B'
        : hand === 'right'
          ? '2B'
          : 'SS';
  if (tuning.catcherRace && intent.race) {
    const race = catcherRace(
      intent.from,
      wide,
      { ...intent.race, receiver: intent.race.receivers[receiver] },
      tuning.catcherRace,
      random,
      intent.leadMs,
      Boolean(tuning.homePlateTiming),
    );
    const defense: DefensiveTouch[] = [{ fielder: 'C', at: { kind: 'position' } }];
    if (race.thrown)
      defense.push({
        fielder: receiver,
        at: { kind: 'base', base: intent.to },
        ...(race.caught && { retires: intent.runnerId }),
      });
    return {
      inning: state.inning,
      batting: state.batting,
      runnerId: intent.runnerId,
      from: intent.from,
      to: intent.to,
      outcome: race.caught ? 'caughtStealing' : 'stolenBase',
      thrown: race.thrown,
      defense,
      afterPlateAppearances,
      timing: race.timing,
    };
  }
  const neutralSafe = Math.min(0.91, intent.baseline + (wide ? 0.045 : 0));
  const safe = Math.min(
    1,
    shiftProbability(neutralSafe, intent.ratingDelta, tuning.maxStealDelta) +
      (intent.windup ?? 0) * (tuning.newQuirks?.windupSafe ?? 0),
  );
  const draw = random();
  const caught = draw < 1 - safe;
  const noThrow = Math.min(
    safe,
    shiftProbability(wide ? 0.18 : 0.025, intent.ratingDelta / 2, tuning.maxCommonDelta),
  );
  const thrown = draw < 1 - noThrow;
  const defense: DefensiveTouch[] = [{ fielder: 'C', at: { kind: 'position' } }];
  if (thrown) {
    defense.push({
      fielder: receiver,
      at: { kind: 'base', base: intent.to },
      ...(caught && { retires: intent.runnerId }),
    });
  }
  return {
    inning: state.inning,
    batting: state.batting,
    runnerId: intent.runnerId,
    from: intent.from,
    to: intent.to,
    outcome: caught ? 'caughtStealing' : 'stolenBase',
    thrown,
    defense,
    afterPlateAppearances,
  };
}

function catcherRating(catcher: LineupPlayer | undefined): number {
  return (
    0.64 * boundedRating(catcher?.fieldingProfile?.exchange) +
    0.36 * boundedRating(catcher?.fieldingProfile?.arm)
  );
}
