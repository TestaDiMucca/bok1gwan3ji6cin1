import type { StatsMetadata, StatsQuery } from '#models/statistics';
import { sortLeagueEntries } from '#helpers/league-order';

/** Keep dependent pickers and the server query on the same single-league scope. */
export function resolveStatsScope(query: StatsQuery, metadata: StatsMetadata): StatsQuery {
  if (query.timeframe === 'career')
    return { ...query, season: 'latest', team: undefined, qualified: false };
  const available = metadata.seasons.filter(
    (s) => !query.ecosystem || s.ecosystem === query.ecosystem,
  );
  const leagues = metadata.leagues.filter((l) => available.some((s) => s.leagueId === l.id));
  const league = query.league ?? sortLeagueEntries(leagues)[0]?.id;
  const seasons = available.filter((s) => s.leagueId === league);
  const selected =
    seasons.find((s) => s.number === query.season) ?? seasons.find((s) => s.latest) ?? seasons[0];
  const season = selected?.number ?? 'latest';
  const team = metadata.teams.some(
    (t) => t.id === query.team && t.leagueId === league && t.seasonNumber === season,
  )
    ? query.team
    : undefined;
  return { ...query, league, season, team };
}
