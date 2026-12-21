import type { BattingSide, PlateAppearanceEvent } from '#models/game-result';

/** Credit each home run that scores the batter and three runners. */
export function grandSlamCounts(plays: readonly PlateAppearanceEvent[], side: BattingSide) {
  const counts = new Map<string, number>();
  for (const play of plays) {
    if (play.batting !== side || play.outcome !== 'homeRun' || play.scoredPlayerIds.length !== 4)
      continue;
    counts.set(play.batterId, (counts.get(play.batterId) ?? 0) + 1);
  }
  return counts;
}
