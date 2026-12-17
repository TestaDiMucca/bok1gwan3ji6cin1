import { readLeague, readLeagueDirectory } from './league.ts';

export async function readScoresOverview(signal: AbortSignal) {
  const leagues = (await readLeagueDirectory(signal)) ?? [];
  const entries = await Promise.all(
    leagues.map(async ({ id }) => [id, await readLeague(id, signal)] as const),
  );
  return { leagues, overviews: new Map(entries) };
}
