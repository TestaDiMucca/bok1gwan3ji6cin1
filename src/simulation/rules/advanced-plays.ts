import type { BaseNumber, Hit, PlayAction, PlayOutcome } from '#models/game-result';
import {
  isHit,
  resolvePlay,
  type Bases,
  type PlayContext,
  type ResolvedPlay,
} from './play-resolution.ts';

export interface AdvancedPlayContext extends PlayContext {
  readonly outs: number;
}

export type GroundPlay =
  | 'batterAtFirst'
  | 'advance'
  | 'forceAtSecond'
  | 'forceAtThird'
  | 'forceAtHome'
  | 'doublePlay'
  | 'triplePlay';
export type ExtraBaseAttempt = 'hold' | 'safe' | 'out';

export interface AdvancementPlan {
  readonly ground?: GroundPlay;
  readonly fromFirst?: ExtraBaseAttempt;
  readonly fromSecond?: ExtraBaseAttempt;
}

type BasesInPlay = [string | null, string | null, string | null];
type Out = Extract<PlayAction, { type: 'out' }>;

const hitDistance: Readonly<Record<Hit, BaseNumber>> = {
  single: 1,
  double: 2,
  triple: 3,
  homeRun: 4,
};
const baseNumbers = [1, 2, 3, 4] as const;
const descendingBases = [2, 1, 0] as const;
const forceTargets = { forceAtSecond: 2, forceAtThird: 3, forceAtHome: 4 } as const;

export function resolveAdvancedPlay(
  outcome: PlayOutcome,
  context: AdvancedPlayContext,
  plan: AdvancementPlan,
  advanceForcedRunnersOnGroundout = false,
): ResolvedPlay {
  if (isHit(outcome)) return resolveHit(outcome, context, plan);
  if (outcome === 'groundout')
    return resolveGroundout(
      context,
      plan.ground ?? 'batterAtFirst',
      advanceForcedRunnersOnGroundout,
    );
  return resolvePlay(outcome, context);
}

function resolveGroundout(
  context: AdvancedPlayContext,
  plan: GroundPlay,
  advanceForcedRunners: boolean,
): ResolvedPlay {
  if (plan === 'batterAtFirst' && advanceForcedRunners && context.bases[0] && context.outs < 2) {
    const batterOut: Out = {
      type: 'out',
      playerId: context.batterId,
      kind: 'batterBeforeFirst',
      base: 1,
    };
    return advanceForcedGroundout(context, batterOut);
  }
  return resolveGroundBall(context, plan);
}

function resolveGroundBall(context: AdvancedPlayContext, plan: GroundPlay): ResolvedPlay {
  const { batterId, bases, outs } = context;
  const batterOut: Out = { type: 'out', playerId: batterId, kind: 'batterBeforeFirst', base: 1 };
  if (plan === 'triplePlay' && canTurnTriple(context)) {
    return orderedPlay(
      'triplePlay',
      [null, null, bases[2]],
      [
        { type: 'out', playerId: bases[1]!, kind: 'force', base: 3 },
        { type: 'out', playerId: bases[0]!, kind: 'force', base: 2 },
        batterOut,
      ],
      outs,
    );
  }
  if (plan === 'doublePlay' && bases[0] && outs < 2) {
    return resolveForce(context, 2, [batterOut]);
  }
  if (plan === 'forceAtSecond' || plan === 'forceAtThird' || plan === 'forceAtHome') {
    const target = forceTargets[plan];
    if (bases.slice(0, target - 1).every(Boolean)) return resolveForce(context, target);
  }
  if (plan !== 'advance' || outs >= 2) return orderedPlay('groundout', bases, [batterOut], outs);

  const destinations: BasesInPlay = [null, null, null];
  const actions: PlayAction[] = [batterOut];
  for (const index of descendingBases) {
    const runner = bases[index];
    if (runner) placeRunner(runner, baseNumbers[index + 1], destinations, actions);
  }
  return orderedPlay('groundout', destinations, actions, outs);
}

function advanceForcedGroundout(
  { bases, outs }: AdvancedPlayContext,
  batterOut: Out,
): ResolvedPlay {
  const [first, second, third] = bases;
  const actions: PlayAction[] = [batterOut];
  if (second && third) actions.push({ type: 'run', playerId: third });
  return orderedPlay('groundout', [null, first, second ?? third], actions, outs);
}

function canTurnTriple({ bases, outs }: AdvancedPlayContext): boolean {
  return outs === 0 && bases[0] !== null && bases[1] !== null;
}

function resolveForce(
  { batterId, bases, outs }: AdvancedPlayContext,
  target: 2 | 3 | 4,
  trailingOuts: readonly Out[] = [],
): ResolvedPlay {
  const forcedRunner = bases[target - 2];
  if (!forcedRunner) throw new Error('A force requires a runner.');
  const actions: PlayAction[] = [
    { type: 'out', playerId: forcedRunner, kind: 'force', base: target },
  ];
  const destinations: BasesInPlay = [trailingOuts.length ? null : batterId, null, null];
  for (const index of descendingBases) {
    const runner = bases[index];
    if (!runner || runner === forcedRunner) continue;
    const forced = bases.slice(0, index).every(Boolean);
    placeRunner(runner, baseNumbers[index + Number(forced)], destinations, actions);
  }
  actions.push(...trailingOuts);
  return orderedPlay(
    trailingOuts.length ? 'doublePlay' : 'fieldersChoice',
    destinations,
    actions,
    outs,
  );
}

function resolveHit(
  outcome: Hit,
  { batterId, bases, outs }: AdvancedPlayContext,
  plan: AdvancementPlan,
): ResolvedPlay {
  const distance = hitDistance[outcome];
  const destinations: BasesInPlay = [null, null, null];
  const actions: PlayAction[] = [];
  const heldRunnerIds: string[] = [];
  const attempts = [plan.fromFirst, plan.fromSecond];
  let remainingOuts = 3 - outs;
  let returnBase: BaseNumber | undefined;

  for (const index of descendingBases) {
    const runner = bases[index];
    if (!runner) continue;
    const destination = baseNumbers[Math.min(3, index + distance)];
    const next = baseNumbers[index + distance + 1];
    const extra = attempts[index];
    if (!extra || !next || (next < 4 && destinations[next - 1] !== null)) {
      placeRunner(runner, destination, destinations, actions);
    } else if (extra === 'out') {
      actions.push({ type: 'out', playerId: runner, kind: 'tag', base: next });
      if (--remainingOuts === 0) break;
    } else {
      placeRunner(runner, extra === 'safe' ? next : destination, destinations, actions);
      returnBase ??= next;
      if (extra === 'hold') heldRunnerIds.push(runner);
    }
  }

  placeRunner(batterId, distance, destinations, actions);
  return {
    ...orderedPlay(outcome, destinations, actions, outs),
    ...(heldRunnerIds.length > 0 ? { heldRunnerIds } : {}),
    ...(returnBase === undefined ? {} : { returnBase }),
  };
}

function placeRunner(
  runner: string,
  base: BaseNumber,
  destinations: BasesInPlay,
  actions: PlayAction[],
) {
  if (base === 4) actions.push({ type: 'run', playerId: runner });
  else destinations[base - 1] = runner;
}

export function orderedPlay(
  outcome: PlayOutcome,
  bases: Bases,
  planned: readonly PlayAction[],
  previousOuts: number,
): ResolvedPlay {
  let outsRecorded = 0;
  const actions: PlayAction[] = [];
  for (const action of planned) {
    actions.push(action);
    if (action.type === 'out' && ++outsRecorded + previousOuts === 3) break;
  }

  const last = actions.at(-1);
  // A third-out force or batter-runner out before first nullifies every run on the play.
  const runsNullified =
    last?.type === 'out' && previousOuts + outsRecorded === 3 && last.kind !== 'tag';
  const credited = runsNullified ? actions.filter(({ type }) => type === 'out') : actions;
  return {
    outcome,
    bases,
    outsRecorded,
    actions: credited,
    scoredPlayerIds: credited.flatMap((action) => (action.type === 'run' ? [action.playerId] : [])),
    retirements: credited.flatMap((action) =>
      action.type === 'out' ? [{ playerId: action.playerId, base: action.base }] : [],
    ),
  };
}
