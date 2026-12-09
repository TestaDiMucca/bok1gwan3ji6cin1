import type { IncidentDetail } from '#models/game-result';

export interface StealAttempt {
  readonly runnerId: string;
  readonly from: 1 | 2 | 3;
  readonly to: 2 | 3 | 4;
  /** A runner who starts after the ball gets away is not attempting a steal. */
  readonly startedBeforePitch: boolean;
  /** The scorer distinguishes an attempted steal from an advance prompted by the loose pitch. */
  readonly outCause?: 'stealAttempt' | 'loosePitch';
}

export interface SimultaneousStealCredits {
  readonly stolenBases: readonly string[];
  readonly caughtStealing: readonly string[];
  readonly charge?: 'wildPitch' | 'passedBall';
}

/** Adjudicate the actual, already ordered and truncated actions from one pitch. */
export function scoreSimultaneousSteals(
  kind: 'wildPitch' | 'passedBall',
  attempts: readonly StealAttempt[],
  actions: IncidentDetail['actions'],
): SimultaneousStealCredits {
  if (new Set(attempts.map(({ runnerId }) => runnerId)).size !== attempts.length)
    throw new Error('A runner cannot have duplicate steal attempts.');
  for (const attempt of attempts)
    if (attempt.to !== attempt.from + 1) throw new Error('A steal must target the next base.');
  const started = attempts.filter(({ startedBeforePitch }) => startedBeforePitch);
  const retiredBeforeTarget = (attempt: StealAttempt) => {
    const out = actions.find(
      (action) => action.runnerId === attempt.runnerId && action.type === 'out',
    );
    return Boolean(out && out.type === 'out' && out.at <= attempt.to);
  };
  const failedMultiple = started.length > 1 && started.some(retiredBeforeTarget);
  const reached = (attempt: StealAttempt) =>
    actions.some(
      (action) =>
        action.type === 'advance' &&
        action.runnerId === attempt.runnerId &&
        action.to >= attempt.to,
    );
  const stolenBases = failedMultiple
    ? []
    : started
        .filter((attempt) => reached(attempt) && !retiredBeforeTarget(attempt))
        .map(({ runnerId }) => runnerId);
  const caughtStealing = started
    .filter((attempt) => retiredBeforeTarget(attempt) && attempt.outCause === 'stealAttempt')
    .map(({ runnerId }) => runnerId);
  const charge = chargeLoosePitch(kind, actions, started);
  return { stolenBases, caughtStealing, ...(charge && { charge }) };
}

function chargeLoosePitch(
  kind: 'wildPitch' | 'passedBall',
  actions: IncidentDetail['actions'],
  attempts: readonly StealAttempt[],
) {
  let anyAdvance = false;
  let extraAdvance = false;
  for (const action of actions) {
    if (action.type === 'out' && !anyAdvance) return undefined;
    if (action.type !== 'advance') continue;
    anyAdvance = true;
    const attempt = attempts.find(({ runnerId }) => runnerId === action.runnerId);
    if (!attempt || action.to > attempt.to) extraAdvance = true;
  }
  return extraAdvance ? kind : undefined;
}
