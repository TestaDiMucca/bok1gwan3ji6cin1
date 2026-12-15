import type { Random } from '#helpers/random';
import type { ExhibitionTeam, LineupPlayer, ThrowingHand } from '#models/exhibition';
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

interface StealIntent {
  readonly runnerId: string;
  readonly from: 1 | 2;
  readonly to: 2 | 3;
  readonly baseline: number;
  readonly ratingDelta: number;
}

export function chooseSteal(
  state: GameState,
  offense: ExhibitionTeam,
  defense: ExhibitionTeam,
  tuning: V3Tuning,
  random: Random,
): StealIntent | undefined {
  const opportunity = eligibleRunner(state.bases);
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
  const attempt = multiplier === 1 ? baseline : Math.min(1, baseline * multiplier);
  if (random() >= shiftRareOdds(attempt, ratingIntent, tuning.maxRareOdds)) return undefined;
  return { ...opportunity, baseline: rates.safe, ratingDelta };
}

function eligibleRunner([first, second, third]: Bases):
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
  const neutralSafe = Math.min(0.91, intent.baseline + (wide ? 0.045 : 0));
  const safe = shiftProbability(neutralSafe, intent.ratingDelta, tuning.maxStealDelta);
  const draw = random();
  const caught = draw < 1 - safe;
  const noThrow = Math.min(
    safe,
    shiftProbability(wide ? 0.18 : 0.025, intent.ratingDelta / 2, tuning.maxCommonDelta),
  );
  const thrown = draw < 1 - noThrow;
  const receiver = intent.to === 3 ? '3B' : hand === 'right' ? '2B' : 'SS';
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
