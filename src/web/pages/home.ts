import type {
  LeagueDirectoryEntry,
  LeagueScoreSlates,
  LeagueScheduledGame,
} from '#models/league/league';
import { randomFor } from '#helpers/generation/selection';
import { sortLeagueEntries } from '#helpers/league-order';

export interface HomeScoreGame {
  readonly league: LeagueDirectoryEntry;
  readonly slate: number;
  readonly game: LeagueScheduledGame;
}

/** Default to four games; fill missing live slots from scheduled, then completed games. */
export function selectHomeGames(
  leagues: readonly LeagueDirectoryEntry[],
  overviews: ReadonlyMap<string, LeagueScoreSlates | null>,
  seed: number,
  limit = 4,
): HomeScoreGame[] {
  const games = [...availableHomeGames(leagues, overviews).values()];
  const active = games.filter(
    ({ game }) => game.status?.state === 'live' || game.status?.state === 'warming',
  );
  const upcoming = games.filter(({ game }) => game.status === undefined);
  const leagueOrder = new Map(sortLeagueEntries(leagues).map(({ id }, index) => [id, index]));
  const byLeagueAndScore = (a: HomeScoreGame, b: HomeScoreGame) =>
    (leagueOrder.get(a.league.id) ?? Number.MAX_SAFE_INTEGER) -
      (leagueOrder.get(b.league.id) ?? Number.MAX_SAFE_INTEGER) ||
    combinedWins(b.game) - combinedWins(a.game);
  upcoming.sort(byLeagueAndScore);
  const past = games.filter(({ game }) => game.status?.state === 'final').sort(byLeagueAndScore);
  const random = randomFor(seed, 'home-score-sampling');
  const selected = weightedSample(active, limit, random);
  selected.push(...upcoming.slice(0, limit - selected.length));
  selected.push(...past.slice(0, limit - selected.length));
  return selected;
}

/** Keep the selected games in order while updating their latest available scores. */
export function refreshHomeGames(
  selected: readonly HomeScoreGame[],
  leagues: readonly LeagueDirectoryEntry[],
  overviews: ReadonlyMap<string, LeagueScoreSlates | null>,
): HomeScoreGame[] {
  const available = availableHomeGames(leagues, overviews);
  return selected.map((entry) => available.get(entry.game.id) ?? entry);
}

function availableHomeGames(
  leagues: readonly LeagueDirectoryEntry[],
  overviews: ReadonlyMap<string, LeagueScoreSlates | null>,
): Map<string, HomeScoreGame> {
  const leagueById = new Map(leagues.map((league) => [league.id, league]));
  const unique = new Map<string, HomeScoreGame>();
  for (const league of leagues) {
    const overview = overviews.get(league.id);
    if (!overview) continue;
    for (const slate of [overview.previous, overview.upcoming]) {
      if (!slate) continue;
      for (const game of slate.games) {
        const gameLeague = leagueById.get(game.home.leagueId ?? league.id) ?? league;
        const candidate = { league: gameLeague, slate: slate.number, game };
        const previous = unique.get(game.id);
        if (!previous || leagueWeight(gameLeague) > leagueWeight(previous.league))
          unique.set(game.id, candidate);
      }
    }
  }
  return unique;
}

function combinedWins(game: LeagueScheduledGame): number {
  return (game.away.record?.wins ?? 0) + (game.home.record?.wins ?? 0);
}

function weightedSample<T extends { readonly league: LeagueDirectoryEntry }>(
  candidates: readonly T[],
  count: number,
  random: () => number,
): T[] {
  const pool = [...candidates];
  const result: T[] = [];
  while (pool.length && result.length < count) {
    const totalWeight = pool.reduce(
      (total, candidate) => total + leagueWeight(candidate.league),
      0,
    );
    let selection = random() * totalWeight;
    const index = pool.findIndex((candidate) => {
      selection -= leagueWeight(candidate.league);
      return selection < 0;
    });
    result.push(pool.splice(index < 0 ? pool.length - 1 : index, 1)[0]);
  }
  return result;
}

function leagueWeight(league: LeagueDirectoryEntry): number {
  // Give Sun leagues three chances per draw, Earth two and Moon one.
  return league.classification === 'sun' ? 3 : league.classification === 'earth' ? 2 : 1;
}
