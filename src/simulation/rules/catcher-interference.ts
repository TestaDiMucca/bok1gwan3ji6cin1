import type { AdvancedPlayContext } from './advanced-plays.ts';
import { resolvePlay, type ResolvedPlay } from './play-resolution.ts';

/** Settle the option after the batted ball has been played. */
export function resolveCatcherInterference(
  play: ResolvedPlay,
  context: AdvancedPlayContext,
  interference = true,
): ResolvedPlay {
  if (!interference) return play;
  const award = resolvePlay('catcherInterference', context);
  const batterReached =
    play.bases.includes(context.batterId) ||
    play.scoredPlayerIds.includes(context.batterId) ||
    Boolean(
      play.retirements?.some(({ playerId, base }) => playerId === context.batterId && base > 1),
    );
  const allAdvanced = context.bases.every(
    (runner, index) =>
      !runner ||
      play.scoredPlayerIds.includes(runner) ||
      play.bases.indexOf(runner) > index ||
      Boolean(
        play.retirements?.some(({ playerId, base }) => playerId === runner && base > index + 2),
      ),
  );
  // A successful play with every runner advancing is mandatory. Otherwise the offense
  // may take a run-producing play when it scores more than the award.
  if (
    (batterReached && allAdvanced) ||
    play.scoredPlayerIds.length > award.scoredPlayerIds.length ||
    (play.scoredPlayerIds.length === award.scoredPlayerIds.length &&
      play.outsRecorded === 0 &&
      baseValue(play) > baseValue(award))
  )
    return play;
  return award;
}

function baseValue(play: ResolvedPlay) {
  return play.bases.reduce((sum, player, index) => sum + (player ? index + 1 : 0), 0);
}
