import type { BaseNumber, LiveBallRuling, PlayAction, PlayOutcome } from '#models/game-result';
import { orderedPlay, type AdvancedPlayContext } from './advanced-plays.ts';
import type { Bases, ResolvedPlay } from './play-resolution.ts';

type Out = Extract<PlayAction, { type: 'out' }>;

export interface TimedPlayAction {
  readonly atMs: number;
  readonly action: PlayAction;
  /** An appeal is supplied only after a defensive action and before its deadline. */
  readonly appeal?: 'retouch' | 'missedBase';
}

/** Resolve the credited third out after all timely appeals have been considered. */
export function finalizeLiveBall(
  outcome: PlayOutcome,
  context: AdvancedPlayContext,
  bases: Bases,
  timed: readonly TimedPlayAction[],
  evidence: readonly LiveBallRuling[],
): ResolvedPlay {
  const ordered = [...timed].sort(
    (a, b) => a.atMs - b.atMs || Number(b.action.type === 'out') - Number(a.action.type === 'out'),
  );
  const retired = new Set<string>();
  const accepted: TimedPlayAction[] = [];
  let outs = context.outs;
  let third = -1;
  for (const [index, entry] of ordered.entries()) {
    const { action, appeal } = entry;
    if (action.type === 'out') {
      if (!eligibleOut(action, context, retired)) continue;
      const forced = forceStillApplies(action.playerId, action.base, context, retired);
      if (action.kind === 'force' && !forced && !appeal) continue;
      const kind = appeal ? (appeal === 'missedBase' && forced ? 'force' : 'tag') : action.kind;
      const out: Out = { ...action, kind };
      accepted.push({ ...entry, action: out });
      retired.add(action.playerId);
      if (++outs === 3) {
        third = index;
        break;
      }
    } else accepted.push(entry);
  }
  let credited = accepted;
  let result = credit(outcome, context, bases, credited);
  if (third >= 0) {
    const beforeThird = accepted.slice(0, -1);
    const earlierOuts = new Set(
      beforeThird.flatMap(({ action }) => (action.type === 'out' ? [action.playerId] : [])),
    );
    for (const entry of ordered.slice(third + 1)) {
      if (!entry.appeal || entry.action.type !== 'out' || earlierOuts.has(entry.action.playerId))
        continue;
      const { action } = entry;
      if (![context.batterId, ...context.bases].includes(action.playerId)) continue;
      const forced = forceStillApplies(action.playerId, action.base, context, earlierOuts);
      const candidate = [
        ...beforeThird,
        {
          ...entry,
          action: {
            ...action,
            kind: entry.appeal === 'missedBase' && forced ? ('force' as const) : ('tag' as const),
          },
        },
      ];
      const alternative = credit(outcome, context, bases, candidate);
      if (alternative.scoredPlayerIds.length < result.scoredPlayerIds.length) {
        credited = candidate;
        result = alternative;
      }
    }
  }
  const removed = new Set(
    credited.flatMap(({ action }) => (action.type === 'out' ? [action.playerId] : [])),
  );
  return {
    ...result,
    bases: bases.map((id) => (id && removed.has(id) ? null : id)) as unknown as Bases,
    liveBallRulings: evidence,
  };
}

function eligibleOut(action: Out, context: AdvancedPlayContext, retired: ReadonlySet<string>) {
  return (
    !retired.has(action.playerId) && [context.batterId, ...context.bases].includes(action.playerId)
  );
}

function forceStillApplies(
  player: string,
  base: BaseNumber,
  context: AdvancedPlayContext,
  retired: ReadonlySet<string>,
) {
  if (player === context.batterId) return base === 1 && !retired.has(player);
  const index = context.bases.indexOf(player);
  return (
    index >= 0 &&
    base === index + 2 &&
    !retired.has(context.batterId) &&
    context.bases.slice(0, index).every((id) => id !== null && !retired.has(id))
  );
}

function credit(
  outcome: PlayOutcome,
  context: AdvancedPlayContext,
  bases: Bases,
  entries: readonly TimedPlayAction[],
) {
  const invalid = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    if (!entry.appeal || entry.action.type !== 'out') continue;
    const id = entry.action.playerId;
    invalid.add(id);
    if (
      context.outs +
        entries.slice(0, index + 1).filter(({ action }) => action.type === 'out').length ===
      3
    ) {
      const rank = context.bases.indexOf(id);
      for (let i = 0; i < rank; i++) if (context.bases[i]) invalid.add(context.bases[i]!);
      invalid.add(context.batterId);
    }
  }
  return orderedPlay(
    outcome,
    bases,
    entries.flatMap(({ action }) =>
      action.type === 'run' && invalid.has(action.playerId) ? [] : [action],
    ),
    context.outs,
  );
}
