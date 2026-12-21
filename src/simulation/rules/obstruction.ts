import { baseCoordinates } from '#helpers/field-layout';
import type { ExhibitionTeam, FieldingPosition } from '#models/exhibition';
import type { BaseNumber, BattedBall, PlayAction } from '#models/game-result';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { receiveAt } from '#simulation/decisions/defense/fielding';
import type { ForceRaceTuning } from '#simulation/models/fielding-tuning';
import type { AdvancedPlayContext } from './advanced-plays.ts';
import { orderedPlay } from './advanced-plays.ts';
import type { ResolvedPlay } from './play-resolution.ts';
import { fielderAt } from './assignments.ts';

const defenders = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'] as const;

interface ObstructionInput {
  readonly play: ResolvedPlay;
  readonly contact: BattedBall | undefined;
  readonly context: AdvancedPlayContext;
  readonly offense: ExhibitionTeam;
  readonly defense: ExhibitionTeam;
  readonly timing: ForceRaceTuning | undefined;
  readonly policy: { readonly chance: number; readonly radius: number } | undefined;
}

/** Resolve a non-playing defender blocking an extra-base runner before the throw. */
export function resolveObstruction(input: ObstructionInput, roll: () => number) {
  const { play, contact, context, offense, defense, timing, policy } = input;
  const unchanged = { play, contact };
  if (
    !timing ||
    !policy ||
    !contact?.fielding?.possessionMs ||
    !contact.fielder ||
    !defense.defensivePlan ||
    !['single', 'double'].includes(play.outcome)
  )
    return unchanged;
  const distance = play.outcome === 'single' ? 1 : 2;
  const tag = play.actions?.find(
    (action) =>
      action.type === 'out' &&
      action.kind === 'tag' &&
      action.base > context.bases.indexOf(action.playerId) + 1 + distance,
  );
  if (!tag || tag.type !== 'out') return unchanged;
  const index = context.bases.indexOf(tag.playerId);
  if (index < 0) return unchanged;
  const runner = offense.lineup.find(({ id }) => id === tag.playerId);
  const arrival =
    ((tag.base - index - 1) * timing.runnerMs) /
    (1 + timing.speedEffect * boundedRating(runner?.traits?.speed));
  // A receiver or the primary fielder is making the play and has right of way.
  if (arrival >= contact.fielding.possessionMs) return unchanged;
  const receiver = receiveAt(tag.base, contact.fielder, contact);
  const target = baseCoordinates[tag.base];
  const blocker = defenders.find((position) => {
    if (position === contact.fielder || position === receiver) return false;
    const start = defense.defensivePlan!.starts[position];
    const distance = Math.hypot(start.x - target.x, start.y - target.y);
    return (
      distance <= policy.radius &&
      timing.reactionMs + (1000 * distance) / timing.fieldingSpeed <= arrival
    );
  });
  if (!blocker || roll() >= policy.chance) return unchanged;
  return recordObstruction(play, contact, context, defense, tag, blocker, arrival);
}

function recordObstruction(
  play: ResolvedPlay,
  contact: BattedBall,
  context: AdvancedPlayContext,
  defense: ExhibitionTeam,
  tag: Extract<PlayAction, { type: 'out' }>,
  blocker: FieldingPosition,
  arrival: number,
) {
  const bases: [string | null, string | null, string | null] = [...play.bases];
  if (tag.base < 4) bases[tag.base - 1] = tag.playerId;
  const actions = (play.actions ?? [])
    .map((action) =>
      action === tag
        ? tag.base === 4
          ? { type: 'run' as const, playerId: tag.playerId }
          : undefined
        : action,
    )
    .filter((action) => action !== undefined);
  const credited = orderedPlay(play.outcome, bases, actions, context.outs);
  return {
    play: {
      ...play,
      ...credited,
      liveBallRulings: [
        ...(play.liveBallRulings ?? []),
        {
          kind: 'obstruction' as const,
          atMs: arrival,
          playerId: fielderAt(defense, blocker)?.id ?? blocker,
          affectedPlayerId: tag.playerId,
          base: tag.base as BaseNumber,
        },
      ],
    },
    contact: {
      ...contact,
      obstruction: { fielder: blocker as FieldingPosition, runnerId: tag.playerId, base: tag.base },
    },
  };
}
