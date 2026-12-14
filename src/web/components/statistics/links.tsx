export function fullStatsHref(
  leagueId: string | undefined,
  season: string | null,
  discipline: 'batting' | 'pitching',
  scope: 'players' | 'teams' = 'players',
  teamId?: string,
) {
  const query = new URLSearchParams({
    league: leagueId ?? 'continental',
    timeframe: 'season',
    discipline: discipline === 'pitching' ? 'pitching' : 'hitting',
  });
  if (scope === 'teams') query.set('view', 'teams');
  if (season) query.set('season', season);
  if (teamId) query.set('team', teamId);
  return `/stats?${query}`;
}
