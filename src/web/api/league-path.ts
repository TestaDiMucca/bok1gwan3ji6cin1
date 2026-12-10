export function leaguePath(leagueId: string | undefined, path = '') {
  return `${leagueId ? `/leagues/${encodeURIComponent(leagueId)}` : '/league'}${path}`;
}

export function leagueApiPath(leagueId: string | undefined, path = '') {
  return `/api${leaguePath(leagueId, path)}`;
}

export function teamPath(
  team: { id: string; leagueId?: string; seasonNumber?: number | null },
  leagueId: string | undefined,
  interleague = false,
) {
  const league = interleague ? (team.leagueId ?? leagueId) : (leagueId ?? team.leagueId);
  const query = new URLSearchParams();
  if (team.seasonNumber) {
    query.set('season', String(team.seasonNumber));
    if (league) query.set('league', league);
  }
  return `/teams/${encodeURIComponent(team.id)}${query.size ? `?${query}` : ''}`;
}

export function seasonSuffix(season?: number | null) {
  return season ? `?season=${season}` : '';
}

export function playoffSchedulePath(leagueId: string | undefined, season?: string | null) {
  const query = new URLSearchParams({ panel: 'playoffs' });
  if (season) query.set('season', season);
  return leaguePath(leagueId, `/schedule?${query}`);
}
