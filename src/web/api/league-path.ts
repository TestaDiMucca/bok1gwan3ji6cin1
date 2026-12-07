export function leaguePath(leagueId: string | undefined, path = '') {
  return `${leagueId ? `/leagues/${encodeURIComponent(leagueId)}` : '/league'}${path}`;
}

export function leagueApiPath(leagueId: string | undefined, path = '') {
  return `/api${leaguePath(leagueId, path)}`;
}

export function teamPath(team: { id: string; leagueId?: string }, leagueId: string | undefined, interleague = false) {
  return leaguePath(interleague ? team.leagueId ?? leagueId : leagueId, `/teams/${encodeURIComponent(team.id)}`);
}
