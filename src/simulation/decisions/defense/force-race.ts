import { catcherPreparation } from '#simulation/decisions/catchers/guidance';
import { baseCoordinates, startingFieldCoordinates } from '#helpers/field-layout';
import type { Random } from '#helpers/random';
import type { ExhibitionTeam, FieldingPosition, LineupPlayer } from '#models/exhibition';
import type { BattedBall, PlayAction, PlayOutcome } from '#models/game-result';
import type { ForceRaceTuning } from '#simulation/models/fielding-tuning';
export type { ForceRaceTuning } from '#simulation/models/fielding-tuning';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { fielderAt } from '#simulation/rules/assignments';
import {
  orderedPlay,
  resolveAdvancedPlay,
  type AdvancedPlayContext,
} from '#simulation/rules/advanced-plays';
import { finalizeLiveBall } from '#simulation/rules/live-ball-rulings';
import { resolvePlateTag } from '#simulation/rules/home-plate-block';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import { receiveAt } from './fielding.ts';
import { baseCall, homeCall } from '#simulation/decisions/umpires/calls';

/** Timings are relative to contact and use field-layout units and milliseconds. */

interface ForceRaceInput {
  readonly umpireRace?: {
    readonly umpire: import('#models/umpire').FrozenUmpire;
    readonly policy: import('#simulation/models/umpire-policy').UmpirePolicy;
    readonly sequence: number;
    readonly roll: () => number;
  };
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

function baseRaceDecision(
  input: ForceRaceInput,
  base: 1 | 2,
  runner: string,
  runnerMs: number,
  defenseMs: number,
  receiver: FieldingPosition,
  tuning: ForceRaceTuning,
  random: Random,
) {
  const race = input.umpireRace;
  const call = race?.policy.baseCalls
    ? baseCall(
        base,
        runner,
        runnerMs,
        defenseMs,
        { ...race, roll: random },
        fielderAt(input.defense, receiver)?.id,
      )
    : undefined;
  return {
    call,
    out: call ? call.ruling === 'out' : wins(runnerMs - defenseMs, tuning.raceSpreadMs, random),
  };
}

function withBaseCalls<T>(play: T, ...calls: (ReturnType<typeof baseCall> | undefined)[]) {
  const recorded = calls.filter((call) => call !== undefined);
  return recorded.length ? { ...play, umpireCalls: recorded } : play;
}

function visibleArrival(predicted: number, ball: number, out: boolean) {
  return out ? Math.max(predicted, ball + 1) : Math.min(predicted, Math.max(0, ball - 1));
}

function adjudicateHomeRace(
  input: ForceRaceInput,
  runner: string,
  arrival: number,
  tag: number,
  receiver: FieldingPosition,
  blocked: boolean,
) {
  const race = input.umpireRace;
  if (!race || blocked) return undefined;
  return homeCall(
    runner,
    arrival,
    tag,
    race.umpire,
    race.policy,
    race.sequence,
    race.roll,
    fielderAt(input.defense, receiver)?.id,
  );
}

function withUmpireCall<T>(play: T, call: ReturnType<typeof adjudicateHomeRace>) {
  return call ? { ...play, umpireCall: call } : play;
}

function receptionTime(
  defense: ExhibitionTeam,
  base: 1 | 2 | 3 | 4,
  holder: FieldingPosition,
  throwArrival: number,
  tuning: ForceRaceTuning,
  contact: BattedBall,
  carryDistance?: number,
) {
  const plan = defense.defensivePlan;
  if (!plan) return throwArrival;
  const receiver = receiveAt(base, holder, contact, carryDistance);
  const player = fielderAt(defense, receiver);
  const arrival =
    tuning.reactionMs +
    (1000 * distance(plan.starts[receiver], baseCoordinates[base])) /
      (tuning.fieldingSpeed * (1 + tuning.speedEffect * boundedRating(player?.traits?.speed)));
  return Math.max(throwArrival, arrival);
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

/** Resolve a selected force at home using the same contact clock as other throws. */
export function resolveHomeForceRace(
  input: ForceRaceInput,
  tuning: ForceRaceTuning | undefined,
  random: Random,
  carryDistance?: number,
  block?: { readonly policy: V3Tuning['homePlateBlock']; readonly roll: () => number },
) {
  const { contact, context, offense, defense } = input;
  const [first, second, third] = context.bases;
  if (!tuning || !contact?.fielder || !first || !second || !third || !homeForceEligible(input))
    return;
  const fielder = contact.fielder;
  const { reaction, arrival, possession, release, reception } = homeThrow(
    defense,
    fielder,
    contact,
    tuning,
    carryDistance,
  );
  const speed = (value: number | undefined) => 1 + tuning.speedEffect * boundedRating(value);
  const runner = offense.lineup.find(({ id }) => id === third);
  const arrivalHome = tuning.runnerMs / speed(runner?.traits?.speed);
  const attemptedOut = wins(arrivalHome - reception, tuning.raceSpreadMs, random);
  const runnerArrivalMs = input.umpireRace
    ? arrivalHome
    : visibleArrival(arrivalHome, reception, attemptedOut);
  const receiver = receiveAt(4, fielder, contact, carryDistance);
  const { tagged, plateBlock } = resolvePlateTag({
    attempted: attemptedOut,
    receiver,
    runnerId: third,
    runnerMs: runnerArrivalMs,
    possessionMs: reception,
    tagMs: reception,
    block,
  });
  const call = adjudicateHomeRace(
    input,
    third,
    runnerArrivalMs,
    reception,
    receiver,
    Boolean(plateBlock),
  );
  const out = call ? call.ruling === 'out' : tagged;
  const atHome = out
    ? { type: 'out' as const, playerId: third, kind: 'force' as const, base: 4 as const }
    : { type: 'run' as const, playerId: third };
  const resolved = finalizeLiveBall(
    'fieldersChoice',
    context,
    [input.batter.id, first, second],
    [{ atMs: out ? reception : runnerArrivalMs, action: atHome }],
    [
      {
        kind: plateBlock ? 'obstruction' : 'baseTouch',
        atMs: plateBlock?.blockMs ?? reception,
        playerId: fielderAt(defense, receiver)?.id ?? receiver,
        base: 4,
      },
    ],
  );
  const play = withUmpireCall(resolved, call);
  return {
    play,
    fielding: {
      fielder,
      reactionMs: reaction,
      arrivalMs: arrival,
      possessionMs: possession,
      releaseMs: release,
    },
    homeMs: reception,
    runnerArrivalMs,
    ...(plateBlock && { plateBlock }),
  };
}

/** A safety runner breaks on a fair bunt and can be tagged at home. */
export function resolveSqueezeRace(
  input: ForceRaceInput,
  tuning: ForceRaceTuning | undefined,
  tagMs: number,
  carryDistance?: number,
  runnerLeadMs = 0,
  block?: { readonly policy: V3Tuning['homePlateBlock']; readonly roll: () => number },
) {
  const { contact, context, offense, defense } = input;
  const third = context.bases[2];
  if (
    !tuning ||
    !third ||
    context.bases[0] ||
    context.bases[1] ||
    context.outs >= 2 ||
    input.outcome !== 'groundout' ||
    !contact?.fielder
  )
    return;
  const fielder = contact.fielder;
  const timing = homeThrow(defense, fielder, contact, tuning, carryDistance);
  const runner = offense.lineup.find(({ id }) => id === third);
  const reads = boundedRating(runner?.traits?.reads);
  const recognition = Math.max(0, tuning.reactionMs * (1 - 0.5 * reads));
  const runnerArrivalMs =
    recognition +
    tuning.runnerMs / (1 + tuning.speedEffect * boundedRating(runner?.traits?.speed)) -
    runnerLeadMs;
  const receiver = receiveAt(4, fielder, contact, carryDistance);
  const tagAt = timing.reception + tagMs;
  const attemptedTag = tagAt <= runnerArrivalMs;
  const { tagged, plateBlock } = resolvePlateTag({
    attempted: attemptedTag,
    receiver,
    runnerId: third,
    runnerMs: runnerArrivalMs,
    possessionMs: timing.reception,
    tagMs: tagAt,
    block,
  });
  const call = adjudicateHomeRace(
    input,
    third,
    runnerArrivalMs,
    tagAt,
    receiver,
    Boolean(plateBlock),
  );
  const resolved = finishSqueeze({
    input,
    third,
    tagAt,
    runnerArrivalMs,
    tagged: call ? call.ruling === 'out' : tagged,
    plateBlock,
    receiver,
  });
  const play = withUmpireCall(resolved, call);
  return {
    play,
    fielding: {
      fielder,
      reactionMs: timing.reaction,
      arrivalMs: timing.arrival,
      possessionMs: timing.possession,
      releaseMs: timing.release,
    },
    homeMs: timing.reception,
    runnerArrivalMs,
    ...(plateBlock && { plateBlock }),
  };
}

function finishSqueeze(input: {
  input: ForceRaceInput;
  third: string;
  tagAt: number;
  runnerArrivalMs: number;
  tagged: boolean;
  plateBlock: ReturnType<typeof resolvePlateTag>['plateBlock'];
  receiver: FieldingPosition;
}) {
  const { input: playInput, third, tagAt, runnerArrivalMs, tagged, plateBlock, receiver } = input;
  return finalizeLiveBall(
    tagged ? 'fieldersChoice' : 'sacrificeBunt',
    playInput.context,
    [playInput.batter.id, null, null],
    [
      {
        atMs: tagged ? tagAt : runnerArrivalMs,
        action: tagged
          ? { type: 'out', playerId: third, base: 4, kind: 'tag' }
          : { type: 'run', playerId: third },
      },
    ],
    [
      {
        kind: plateBlock ? 'obstruction' : 'tag',
        atMs: plateBlock?.blockMs ?? tagAt,
        playerId: fielderAt(playInput.defense, receiver)?.id ?? receiver,
        base: 4,
      },
    ],
  );
}

function homeThrow(
  defense: ExhibitionTeam,
  fielder: NonNullable<BattedBall['fielder']>,
  contact: BattedBall,
  tuning: ForceRaceTuning,
  carryDistance?: number,
) {
  const player = fielderAt(defense, fielder);
  const speed = (value: number | undefined) => 1 + tuning.speedEffect * boundedRating(value);
  const throwSpeed =
    tuning.throwSpeed * (1 + tuning.armEffect * boundedRating(player?.fieldingProfile?.arm));
  const preparation = catcherPreparation(defense, fielder);
  const reaction = Math.max(0, tuning.reactionMs - preparation);
  const arrival =
    reaction +
    (1000 *
      distance(
        defense.defensivePlan?.starts[fielder] ?? startingFieldCoordinates[fielder],
        contact,
      )) /
      (tuning.fieldingSpeed * speed(player?.traits?.speed));
  const recorded = contact.fielding?.fielder === fielder ? contact.fielding : undefined;
  const possession = Math.max(arrival, recorded?.possessionMs ?? recorded?.ballArrivalMs ?? 0);
  const release = possession + tuning.pickupMs;
  const reception = receptionTime(
    defense,
    4,
    fielder,
    release + (1000 * distance(contact, baseCoordinates[4])) / throwSpeed,
    tuning,
    contact,
    carryDistance,
  );
  return { reaction, arrival, possession, release, reception };
}

function homeForceEligible(input: ForceRaceInput) {
  const contact = input.contact;
  return (
    input.outcome === 'groundout' &&
    contact?.kind === 'groundBall' &&
    Boolean(contact.fielder && ['P', '1B', '2B', '3B', 'SS', 'C'].includes(contact.fielder))
  );
}

/** Returns undefined for legacy tuning and plays outside the supported force-at-second model. */
export function resolveForceRace(
  input: ForceRaceInput,
  tuning: ForceRaceTuning | undefined,
  forceRandom: Random,
  relayRandom: Random,
  carryDistance?: number,
  runnerLeadMs = 0,
) {
  const { contact, context, offense, defense, batter } = input;
  if (!eligible(input, tuning) || !tuning || !contact) return undefined;
  const fielder = contact.fielder as FieldingPosition;
  const player = fielderAt(defense, fielder);
  const runner = offense.lineup.find((item) => item.id === context.bases[0]);
  const speed = (value: number | undefined) => 1 + tuning.speedEffect * boundedRating(value);
  const throwSpeed =
    tuning.throwSpeed * (1 + tuning.armEffect * boundedRating(player?.fieldingProfile?.arm));
  const preparation = catcherPreparation(defense, fielder);
  const reaction = preparation ? Math.max(0, tuning.reactionMs - preparation) : tuning.reactionMs;
  const arrival =
    reaction +
    (1000 *
      distance(
        defense.defensivePlan?.starts[fielder] ?? startingFieldCoordinates[fielder],
        contact,
      )) /
      (tuning.fieldingSpeed * speed(player?.traits?.speed));
  // The ball is assumed available when the fielder arrives; rolling-ball timing is not modeled here.
  const possession = arrival;
  const release = possession + tuning.pickupMs;
  const second = receptionTime(
    defense,
    2,
    fielder,
    release + (1000 * distance(contact, baseCoordinates[2])) / throwSpeed,
    tuning,
    contact,
    carryDistance,
  );
  const runnerSecond = Math.max(0, tuning.runnerMs / speed(runner?.traits?.speed) - runnerLeadMs);
  const batterFirst = tuning.runnerMs / speed(batter.traits?.speed);
  const secondDecision = baseRaceDecision(
    input,
    2,
    context.bases[0]!,
    runnerSecond,
    second,
    receiveAt(2, fielder, contact, carryDistance),
    tuning,
    forceRandom,
  );
  const force = secondDecision.out;
  const visibleRunnerSecond = secondDecision.call
    ? runnerSecond
    : visibleArrival(runnerSecond, second, force);
  const fielding = {
    fielder,
    reactionMs: reaction,
    arrivalMs: arrival,
    possessionMs: possession,
    releaseMs: release,
  };
  if (!force) {
    return {
      play: withBaseCalls(missedForce(context), secondDecision.call),
      fielding,
      secondMs: second,
      runnerSecondMs: visibleRunnerSecond,
    };
  }
  const relayRelease = second + tuning.relayExchangeMs;
  const relay = receptionTime(
    defense,
    1,
    receiveAt(2, fielder, contact, carryDistance),
    relayRelease + (1000 * distance(baseCoordinates[2], baseCoordinates[1])) / tuning.throwSpeed,
    tuning,
    contact,
    carryDistance,
  );
  const firstDecision = baseRaceDecision(
    input,
    1,
    batter.id,
    batterFirst,
    relay,
    receiveAt(1, receiveAt(2, fielder, contact, carryDistance), contact, carryDistance),
    tuning,
    relayRandom,
  );
  const double = firstDecision.out;
  const play = resolveAdvancedPlay('groundout', context, {
    ground: double ? 'doublePlay' : 'forceAtSecond',
  });
  return {
    play: withBaseCalls(play, secondDecision.call, firstDecision.call),
    fielding,
    secondMs: second,
    runnerSecondMs: visibleRunnerSecond,
    relayReleaseMs: relayRelease,
    firstMs: relay,
    batterFirstMs: firstDecision.call ? batterFirst : visibleArrival(batterFirst, relay, double),
  };
}
