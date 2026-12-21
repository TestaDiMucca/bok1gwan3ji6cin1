import { baseCoordinates } from '#helpers/field-layout';
import type { Random } from '#helpers/random';
import type { ExhibitionTeam, FieldingPosition } from '#models/exhibition';
import type {
  BallMotionSegment,
  BaseNumber,
  BattedBall,
  DefensiveTouch,
  LiveBallRuling,
  PlayOutcome,
} from '#models/game-result';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import { receiveAt } from '#simulation/decisions/defense/fielding';
import { airHangTime } from '#simulation/decisions/defense/range-fielding';
import { boundedRating, shiftProbability } from '#simulation/decisions/pitch-contact/ratings';
import { sacrificeTagOutChance } from '#simulation/decisions/runners/tag-up';
import { fielderAt } from '#simulation/rules/assignments';
import type { AdvancedPlayContext } from '#simulation/rules/advanced-plays';
import { finalizeLiveBall, type TimedPlayAction } from '#simulation/rules/live-ball-rulings';

interface CatchInput {
  readonly outcome: PlayOutcome;
  readonly contact?: BattedBall;
  readonly context: AdvancedPlayContext;
  readonly offense: ExhibitionTeam;
  readonly defense: ExhibitionTeam;
}

type Draw = (stage: string) => Random;
type Policy = NonNullable<V3Tuning['coordinatedAir']>;
type Race = NonNullable<V3Tuning['forceRace']>;
interface CatchContext extends Omit<CatchInput, 'contact'> {
  contact: BattedBall;
  tuning: V3Tuning;
  policy: Policy;
  race: Race;
  draw: Draw;
  dropped: boolean;
}

function distance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function eligible({ outcome, contact, context }: CatchInput) {
  return Boolean(
    contact?.fielder &&
    context.outs < 2 &&
    ['flyout', 'lineout', 'foulOut', 'infieldFly'].includes(outcome) &&
    (contact.fielding || outcome === 'foulOut' || outcome === 'infieldFly'),
  );
}

/** Coordinate runners from first touch. A catch must be secure before an appeal can succeed. */
export function coordinateCatch(input: CatchInput, tuning: V3Tuning, draw: Draw) {
  const { contact } = input;
  const policy = tuning.coordinatedAir;
  const race = tuning.forceRace;
  if (!policy || !race || !contact || contact.spectatorInterference || !eligible(input)) return;
  const fielder = contact.fielding?.fielder ?? contact.fielder!;
  const holder = fielderAt(input.defense, fielder);
  if (!holder) return;
  const rules: CatchContext = {
    ...input,
    contact,
    tuning,
    policy,
    race,
    draw,
    dropped: input.outcome === 'infieldFly' && Boolean(contact.infieldFlyDropped),
  };
  const firstTouch =
    contact.fielding?.ballArrivalMs ??
    (input.outcome === 'infieldFly'
      ? airHangTime(contact, tuning.range, draw('live-ball-popup-flight'))
      : policy.foulTouchMs);
  if (firstTouch < 0) return;
  const delay = rules.dropped
    ? tuning.range.air.pickupMs + tuning.range.recoveryMs
    : draw('live-ball-juggle')() < policy.juggleChance
      ? policy.juggleMs
      : 0;
  const state = catchState(rules, fielder, holder.id, firstTouch, firstTouch + delay);
  for (const from of [3, 2, 1] as const) {
    if (state.outs >= 3) break;
    advanceRunner(rules, state, from);
  }
  settleRetouchAppeals(rules, state);
  return finishCatch(rules, state, fielder, firstTouch, firstTouch + delay);
}

function catchState(
  rules: CatchContext,
  fielder: FieldingPosition,
  holder: string,
  first: number,
  secure: number,
) {
  const { context, dropped, contact } = rules;
  return {
    bases: [...context.bases] as [string | null, string | null, string | null],
    timed: [
      {
        atMs: dropped ? first : secure,
        action: { type: 'out', playerId: context.batterId, base: 1, kind: 'batterBeforeFirst' },
      },
    ] as TimedPlayAction[],
    evidence: [
      { kind: 'firstTouch', atMs: first, playerId: holder },
      { kind: dropped ? 'possession' : 'secureCatch', atMs: secure, playerId: holder },
    ] as LiveBallRuling[],
    touches: [{ fielder, at: { kind: 'contact' }, retires: context.batterId }] as DefensiveTouch[],
    motion: [
      {
        kind: 'flight',
        from: baseCoordinates[4],
        to: { x: contact.x, y: contact.y },
        startMs: 0,
        endMs: first,
      },
    ] as BallMotionSegment[],
    ballAt: { x: contact.x, y: contact.y },
    ballTime: secure,
    ballHolder: fielder,
    first,
    outs: context.outs + 1,
    pending: [] as { id: string; from: 1 | 2 | 3; arrival: number }[],
  };
}

type CatchState = ReturnType<typeof catchState>;

function goProbability(rules: CatchContext, from: number, depth: number) {
  if (rules.dropped) return rules.policy.droppedInfieldAdvance;
  if (from === 3) return Math.min(0.96, rules.tuning.sacrificeAttempt + depth - 0.7);
  const extra = rules.tuning.additionalTagUps;
  return extra && depth >= extra.minimumDepth ? extra.attempt : 0;
}

function advanceRunner(rules: CatchContext, state: CatchState, from: 1 | 2 | 3) {
  const id = rules.context.bases[from - 1];
  const to = (from + 1) as BaseNumber;
  if (!id || (to < 4 && state.bases[to - 1])) return;
  const runner = rules.offense.lineup.find((player) => player.id === id);
  const speed = boundedRating(runner?.traits?.speed);
  const risk = boundedRating(runner?.traits?.riskAppetite);
  const depth = Math.hypot(rules.contact.x, rules.contact.y);
  const neutral = goProbability(rules, from, depth);
  if (
    neutral <= 0 ||
    rules.draw('live-ball-go-' + from)() >=
      shiftProbability(neutral, 0.014 * risk + 0.008 * speed, rules.tuning.maxCommonDelta)
  )
    return;
  const arrival = state.first + rules.race.runnerMs / (1 + rules.race.speedEffect * speed);
  const early =
    !rules.dropped && rules.draw('live-ball-leave-' + from)() < rules.policy.earlyDepartureChance;
  if (early)
    state.evidence.push({
      kind: 'earlyDeparture',
      atMs: Math.max(0, state.first - 120),
      playerId: id,
      base: from,
    });
  if (!rules.dropped && !early)
    state.evidence.push({ kind: 'retouch', atMs: state.first, playerId: id, base: from });
  const appeal = early && rules.draw('live-ball-appeal-' + from)() < rules.policy.appealChance;
  if (appeal) state.pending.push({ id, from, arrival });
  const tagged =
    !appeal &&
    challengeRunner(rules, state, { id, from, to, arrival, appeal: false, speed, depth });
  state.bases[from - 1] = null;
  if (tagged) return;
  if (to === 4) state.timed.push({ atMs: arrival, action: { type: 'run', playerId: id } });
  else state.bases[to - 1] = id;
  state.evidence.push({ kind: 'baseTouch', atMs: arrival, playerId: id, base: to });
}

function settleRetouchAppeals(rules: CatchContext, state: CatchState) {
  for (const attempt of state.pending) {
    if (state.timed.some(({ action }) => action.type === 'out' && action.playerId === attempt.id))
      continue;
    if (state.outs >= 3 && !appealCanCancelRun(rules.context, state, attempt.id)) continue;
    state.ballTime = Math.max(state.ballTime, ...state.evidence.map(({ atMs }) => atMs));
    challengeRunner(rules, state, {
      ...attempt,
      to: (attempt.from + 1) as BaseNumber,
      appeal: true,
      speed: 0,
      depth: 0,
    });
  }
}

function appealCanCancelRun(context: AdvancedPlayContext, state: CatchState, id: string) {
  const rank = context.bases.indexOf(id);
  return state.timed.some(
    ({ action }) => action.type === 'run' && context.bases.indexOf(action.playerId) <= rank,
  );
}

interface Attempt {
  id: string;
  from: 1 | 2 | 3;
  to: BaseNumber;
  arrival: number;
  appeal: boolean;
  speed: number;
  depth: number;
}

function challengeRunner(rules: CatchContext, state: CatchState, attempt: Attempt) {
  const { id, from, to, arrival, appeal, speed, depth } = attempt;
  const target = appeal ? from : to;
  const point = baseCoordinates[target];
  const arm = boundedRating(fielderAt(rules.defense, state.ballHolder)?.fieldingProfile?.arm);
  const release = state.ballTime + rules.race.relayExchangeMs;
  const receive =
    release +
    (1000 * distance(state.ballAt, point)) /
      (rules.race.throwSpeed * (1 + rules.race.armEffect * arm));
  const tag = receive + (appeal ? 0 : rules.policy.tagMs);
  // Most advances are uncontested. Use the existing tag-up risk model for a winning throw.
  const challenge =
    !appeal &&
    tag < arrival &&
    rules.draw('live-ball-challenge-' + from)() <
      sacrificeTagOutChance(depth, arm, speed, rules.tuning.maxRareOdds);
  if (!appeal && !challenge && !(tag >= arrival && tag < arrival + rules.race.raceSpreadMs))
    return false;
  const receiver = receiveAt(target, state.ballHolder, rules.contact);
  state.motion.push({
    kind: receiver === state.ballHolder ? 'carry' : 'throw',
    from: state.ballAt,
    to: point,
    startMs: release,
    endMs: receive,
  });
  const tagged = appeal || tag < arrival;
  state.touches.push({
    fielder: receiver,
    at: { kind: 'base', base: target },
    ...(tagged && { retires: id }),
  });
  state.ballAt = point;
  state.ballHolder = receiver;
  state.ballTime = tagged ? tag : receive;
  if (!tagged) return false;
  state.outs++;
  state.timed.push({
    atMs: tag,
    action: { type: 'out', playerId: id, base: target, kind: 'tag' },
    ...(appeal && { appeal: 'retouch' }),
  });
  state.evidence.push(
    appeal
      ? { kind: 'appeal', atMs: tag, playerId: id, base: from, reason: 'retouch' }
      : { kind: 'tag', atMs: tag, playerId: id, base: to },
  );
  return true;
}

function finishCatch(
  rules: CatchContext,
  state: CatchState,
  fielder: FieldingPosition,
  first: number,
  secure: number,
) {
  const { outcome, context, contact, dropped } = rules;
  const scored = finalizeLiveBall(outcome, context, state.bases, state.timed, state.evidence);
  const retired = new Set(scored.retirements?.map(({ playerId }) => playerId));
  const touches = state.touches.map((touch) =>
    touch.retires && !retired.has(touch.retires) ? { fielder: touch.fielder, at: touch.at } : touch,
  );
  const outfieldCatch =
    ['LF', 'CF', 'RF'].includes(fielder) || Math.hypot(contact.x, contact.y) >= 0.52;
  const sacrifice =
    scored.scoredPlayerIds.length &&
    outcome !== 'infieldFly' &&
    outfieldCatch &&
    (contact.kind === 'flyBall' || contact.kind === 'lineDrive');
  const result = sacrifice
    ? 'sacrificeFly'
    : outcome !== 'infieldFly' && scored.outsRecorded === 3
      ? 'triplePlay'
      : outcome !== 'infieldFly' && scored.outsRecorded === 2
        ? 'doublePlay'
        : outcome;
  return {
    play: {
      ...scored,
      outcome: result,
      retirements: scored.retirements?.filter(({ playerId }) => playerId !== context.batterId),
      liveBallDefense: touches,
    },
    contact: {
      ...contact,
      ...(outcome === 'foulOut' && { foul: true }),
      ...(dropped &&
        state.evidence.some(({ kind }) => kind === 'baseTouch') && { infieldFlyError: true }),
      fielding: {
        ...contact.fielding,
        fielder,
        reactionMs: contact.fielding?.reactionMs ?? 0,
        arrivalMs: contact.fielding?.arrivalMs ?? first,
        ballArrivalMs: first,
        possessionMs: secure,
      },
      motion: state.motion,
    },
  };
}
