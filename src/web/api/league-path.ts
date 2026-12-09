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
  return leaguePath(
    interleague ? (team.leagueId ?? leagueId) : leagueId,
    `/teams/${encodeURIComponent(team.id)}${seasonSuffix(team.seasonNumber)}`,
  );
}

export function seasonSuffix(season?: number | null) {
  return season ? `?season=${season}` : '';
}

export function playoffSchedulePath(leagueId: string | undefined, season?: string | null) {
  const query = new URLSearchParams({ panel: 'playoffs' });
  if (season) query.set('season', season);
  return leaguePath(leagueId, `/schedule?${query}`);
}
