import type {
  LeagueDirectoryEntry,
  LeagueScoreSlates,
  LeagueScheduledGame,
  LeagueSlate,
} from '#models/league/league';
import { sortLeagueEntries } from '#helpers/league-order';

export interface ScoresLeagueCard {
  readonly league: LeagueDirectoryEntry;
  readonly slate: LeagueSlate;
  readonly games: readonly LeagueScheduledGame[];
}

export function scoresLeagueCards(
  leagues: readonly LeagueDirectoryEntry[],
  overviews: ReadonlyMap<string, LeagueScoreSlates | null>,
): ScoresLeagueCard[] {
  const sorted = sortLeagueEntries(leagues).flatMap((league) => {
    const overview = overviews.get(league.id);
    if (!overview) return [];
    return [{ league, overview }];
  });
  const hasLiveGames = sorted.some(({ overview }) =>
    [overview.upcoming, overview.previous].some((slate) =>
      slate?.games.some(({ status }) => status?.state === 'live'),
    ),
  );

  return sorted.flatMap(({ league, overview }) => {
    const slate = [overview.upcoming, overview.previous].find((candidate) =>
      candidate?.games.some(({ status }) => status?.state === 'live'),
    );
    const chosen = hasLiveGames ? slate : (overview.upcoming ?? overview.previous);
    if (!chosen) return [];
    const games = [...chosen.games].sort((a, b) => combinedWins(b) - combinedWins(a));
    if (games.length === 0) return [];
    return [
      {
        league,
        slate: chosen,
        games,
      },
    ];
  });
}

function combinedWins(game: LeagueScheduledGame): number {
  return (game.away.record?.wins ?? 0) + (game.home.record?.wins ?? 0);
}
