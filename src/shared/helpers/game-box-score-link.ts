/** Attach the relevant club to a league game link without changing other links. */
export function boxScoreTeamLink(path: string, teamId?: string | null) {
  if (!teamId || !/^\/leagues\/[^/?#]+\/games\/[^/?#]+(?:[?#]|$)/.test(path)) return path;
  const url = new URL(path, 'https://local.invalid');
  if (!url.searchParams.has('team')) url.searchParams.set('team', teamId);
  return url.pathname + url.search + url.hash;
}
