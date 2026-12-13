import { expect, it } from 'vitest';
import { resolveStatsScope } from './stats-scope.ts';
import type { StatsMetadata, StatsQuery } from '#models/statistics';

const metadata: StatsMetadata = {
  leagues: [
    { id: 'a', name: 'A', currentSlate: 1, seasonCount: 1 },
    { id: 'b', name: 'B', currentSlate: 2, seasonCount: 2 },
  ],
  seasons: [
    { id: 'a1', leagueId: 'a', number: 1, name: 'A one', latest: true },
    { id: 'b2', leagueId: 'b', number: 2, name: 'B two', latest: true },
  ],
  teams: [
    { id: 'a-team', leagueId: 'a', seasonNumber: 1, name: 'A team' },
    { id: 'b-team', leagueId: 'b', seasonNumber: 2, name: 'B team' },
  ],
};
const query: StatsQuery = {
  view: 'players',
  discipline: 'hitting',
  timeframe: 'season',
  season: 'latest',
  phase: 'regular',
  positions: [],
  qualified: false,
  hideNoStats: false,
  sort: 'hr',
  direction: 'desc',
  page: 1,
  limit: 25,
};
it('defaults to the first sorted league and resolves its actual latest season', () => {
  expect(resolveStatsScope(query, metadata)).toMatchObject({ league: 'b', season: 2 });
  expect(resolveStatsScope({ ...query, league: 'a' }, metadata)).toMatchObject({
    league: 'a',
    season: 1,
  });
  expect(
    resolveStatsScope({ ...query, league: 'b', season: 1, team: 'a-team' }, metadata),
  ).toMatchObject({ league: 'b', season: 2, team: undefined });
  expect(
    resolveStatsScope({ ...query, league: 'b', season: 2, team: 'b-team' }, metadata).team,
  ).toBe('b-team');
});
it('keeps empty worlds empty without manufacturing a league', () => {
  expect(resolveStatsScope(query, { leagues: [], seasons: [], teams: [] })).toMatchObject({
    league: undefined,
    season: 'latest',
    team: undefined,
  });
});
it('keeps career league selection optional while ignoring season, team and qualification', () => {
  const all = resolveStatsScope(
    { ...query, timeframe: 'career', season: 1, team: 'a-team', qualified: true },
    metadata,
  );
  expect(all).toMatchObject({
    season: 'latest',
    team: undefined,
    qualified: false,
  });
  expect(all.league).toBeUndefined();
  expect(resolveStatsScope({ ...all, league: 'b' }, metadata).league).toBe('b');
});
