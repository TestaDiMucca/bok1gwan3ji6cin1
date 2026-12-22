import type {
  BaseNumber,
  BaseRetirement,
  DefensiveTouch,
  Hit,
  LiveBallRuling,
  PlayAction,
  PlayOutcome,
  RunnerMove,
} from '#models/game-result';

export type Bases = readonly [string | null, string | null, string | null];

export interface PlayContext {
  readonly batterId: string;
  readonly bases: Bases;
}

export type GroundBallPlan = 'batterAtFirst' | 'forceAtSecond';

export interface ResolvedPlay {
  readonly umpireCall?: import('#models/umpire').UmpireCall;
  readonly umpireCalls?: readonly import('#models/umpire').UmpireCall[];
  readonly outcome: PlayOutcome;
  readonly bases: Bases;
  readonly outsRecorded: number;
  readonly scoredPlayerIds: readonly string[];
  readonly retirements?: readonly BaseRetirement[];
  readonly actions?: readonly PlayAction[];
  readonly heldRunnerIds?: readonly string[];
  readonly returnBase?: BaseNumber;
  readonly liveBallRulings?: readonly LiveBallRuling[];
  readonly liveBallDefense?: readonly DefensiveTouch[];
}

const hitDistances = { single: 1, double: 2, triple: 3, homeRun: 4 } satisfies Record<Hit, number>;

export function isHit(outcome: PlayOutcome): outcome is Hit {
  return Object.hasOwn(hitDistances, outcome);
}

export function resolvePlay(
  outcome: PlayOutcome,
  { batterId, bases }: PlayContext,
  groundBallPlan: GroundBallPlan = 'batterAtFirst',
): ResolvedPlay {
  if (isHit(outcome)) return advanceOnHit(outcome, batterId, bases);
  if (
    outcome === 'walk' ||
    outcome === 'hitByPitch' ||
    outcome === 'reachedOnError' ||
    outcome === 'catcherInterference'
  ) {
    return advanceOnAward(outcome, batterId, bases);
  }
  if (outcome === 'groundout') return resolveGroundout(batterId, bases, groundBallPlan);
  return { outcome, bases, outsRecorded: 1, scoredPlayerIds: [] };
}

function resolveGroundout(batterId: string, bases: Bases, plan: GroundBallPlan): ResolvedPlay {
  const [first, second, third] = bases;
  if (plan === 'forceAtSecond' && first !== null && second === null) {
    return {
      outcome: 'fieldersChoice',
      bases: [batterId, null, third],
      outsRecorded: 1,
      scoredPlayerIds: [],
      retirements: [{ playerId: first, base: 2 }],
    };
  }
  return {
    outcome: 'groundout',
    bases,
    outsRecorded: 1,
    scoredPlayerIds: [],
    retirements: [{ playerId: batterId, base: 1 }],
  };
}

const startingBases = [0, 1, 2, 3] as const;
const destinations: readonly BaseNumber[] = [1, 2, 3];

export function runnerMoves(bases: Bases, batterId: string, play: ResolvedPlay): RunnerMove[] {
  const moves: RunnerMove[] = [];
  [batterId, ...bases].forEach((playerId, index) => {
    if (playerId === null) return;
    const from = startingBases[index];
    const retirement = play.retirements?.find((out) => out.playerId === playerId);
    const base = destinations[play.bases.indexOf(playerId)];

    if (retirement) moves.push({ playerId, from, to: retirement.base, result: 'out' });
    else if (play.scoredPlayerIds.includes(playerId))
      moves.push({ playerId, from, to: 4, result: 'run' });
    else if (base !== undefined && base > from)
      moves.push({ playerId, from, to: base, result: 'safe' });
  });
  return moves;
}

function advanceOnAward(
  outcome: 'walk' | 'hitByPitch' | 'reachedOnError' | 'catcherInterference',
  batterId: string,
  [first, second, third]: Bases,
): ResolvedPlay {
  const forceThird = first !== null && second !== null;
  return {
    outcome,
    bases: [batterId, first ?? second, forceThird ? second : third],
    outsRecorded: 0,
    scoredPlayerIds: forceThird && third !== null ? [third] : [],
  };
}

function advanceOnHit(outcome: Hit, batterId: string, bases: Bases): ResolvedPlay {
  const distance = hitDistances[outcome];
  const nextBases: [string | null, string | null, string | null] = [null, null, null];
  const scoredPlayerIds: string[] = [];

  for (let index = 2; index >= 0; index--) {
    const runner = bases[index];
    if (runner === null) continue;
    const destination = index + distance;
    if (destination >= 3) scoredPlayerIds.push(runner);
    else nextBases[destination] = runner;
  }

  if (outcome === 'homeRun') scoredPlayerIds.push(batterId);
  else nextBases[distance - 1] = batterId;

  return { outcome, bases: nextBases, outsRecorded: 0, scoredPlayerIds };
}
