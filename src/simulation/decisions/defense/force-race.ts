import { catcherPreparation } from '#simulation/decisions/catchers/guidance';
import { baseCoordinates, startingFieldCoordinates } from '#helpers/field-layout';
import type { Random } from '#helpers/random';
import type { ExhibitionTeam, FieldingPosition, LineupPlayer } from '#models/exhibition';
import type { BattedBall, PlayAction, PlayOutcome } from '#models/game-result';
import type { ForceRaceTuning } from '#simulation/models/fielding-tuning';
export type { ForceRaceTuning } from '#simulation/models/fielding-tuning';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import {
  orderedPlay,
  resolveAdvancedPlay,
  type AdvancedPlayContext,
} from '#simulation/rules/advanced-plays';

/** Timings are relative to contact and use field-layout units and milliseconds. */

interface ForceRaceInput {
  readonly outcome: PlayOutcome;
  readonly contact?: BattedBall;
  readonly context: AdvancedPlayContext;
  readonly offense: ExhibitionTeam;
  readonly defense: ExhibitionTeam;
  readonly batter: LineupPlayer;
}

function distance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function wins(margin: number, spread: number, random: Random) {
  return random() < Math.max(0, Math.min(1, 0.5 + margin / (2 * Math.max(1, spread))));
}

function visibleArrival(predicted: number, ball: number, out: boolean) {
  return out ? Math.max(predicted, ball + 1) : Math.min(predicted, Math.max(0, ball - 1));
}

function eligible(input: ForceRaceInput, tuning: ForceRaceTuning | undefined) {
  return Boolean(
    tuning &&
    input.outcome === 'groundout' &&
    input.contact?.kind === 'groundBall' &&
    input.context.bases[0] &&
    input.context.outs < 2 &&
    input.contact.fielder &&
    ['P', '1B', '2B', '3B', 'SS'].includes(input.contact.fielder),
  );
}

function missedForce(context: AdvancedPlayContext) {
  const [first, second, third] = context.bases;
  const actions: PlayAction[] = third && second ? [{ type: 'run', playerId: third }] : [];
  return orderedPlay(
    'fieldersChoice',
    [context.batterId, first, second ?? third],
    actions,
    context.outs,
  );
}

/** Returns undefined for legacy tuning and plays outside the supported force-at-second model. */
export function resolveForceRace(
  input: ForceRaceInput,
  tuning: ForceRaceTuning | undefined,
  forceRandom: Random,
  relayRandom: Random,
) {
  const { contact, context, offense, defense, batter } = input;
  if (!eligible(input, tuning) || !tuning || !contact) return undefined;
  const fielder = contact.fielder as FieldingPosition;
  const player =
    fielder === 'P'
      ? defense.startingPitcher
      : defense.lineup.find((item) => item.position === fielder);
  const runner = offense.lineup.find((item) => item.id === context.bases[0]);
  const speed = (value: number | undefined) => 1 + tuning.speedEffect * boundedRating(value);
  const throwSpeed =
    tuning.throwSpeed * (1 + tuning.armEffect * boundedRating(player?.fieldingProfile?.arm));
  const preparation = catcherPreparation(defense, fielder);
  const reaction = preparation ? Math.max(0, tuning.reactionMs - preparation) : tuning.reactionMs;
  const arrival =
    reaction +
    (1000 * distance(startingFieldCoordinates[fielder], contact)) /
      (tuning.fieldingSpeed * speed(player?.traits?.speed));
  // The ball is assumed available when the fielder arrives; rolling-ball timing is not modeled here.
  const possession = arrival;
  const release = possession + tuning.pickupMs;
  const second = release + (1000 * distance(contact, baseCoordinates[2])) / throwSpeed;
  const runnerSecond = tuning.runnerMs / speed(runner?.traits?.speed);
  const batterFirst = tuning.runnerMs / speed(batter.traits?.speed);
  const force = wins(runnerSecond - second, tuning.raceSpreadMs, forceRandom);
  const visibleRunnerSecond = visibleArrival(runnerSecond, second, force);
  const fielding = {
    fielder,
    reactionMs: reaction,
    arrivalMs: arrival,
    possessionMs: possession,
    releaseMs: release,
  };
  if (!force) {
    return {
      play: missedForce(context),
      fielding,
      secondMs: second,
      runnerSecondMs: visibleRunnerSecond,
    };
  }
  const relayRelease = second + tuning.relayExchangeMs;
  const relay =
    relayRelease + (1000 * distance(baseCoordinates[2], baseCoordinates[1])) / tuning.throwSpeed;
  const double = wins(batterFirst - relay, tuning.raceSpreadMs, relayRandom);
  return {
    play: resolveAdvancedPlay('groundout', context, {
      ground: double ? 'doublePlay' : 'forceAtSecond',
    }),
    fielding,
    secondMs: second,
    runnerSecondMs: visibleRunnerSecond,
    relayReleaseMs: relayRelease,
    firstMs: relay,
    batterFirstMs: visibleArrival(batterFirst, relay, double),
  };
}
