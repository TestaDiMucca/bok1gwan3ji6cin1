import { expect, it } from 'vitest';
import type { CareerBatting } from '#models/league/league-stats';
import type { HonorContribution } from './evidence.ts';
import { rankWorldHonors } from './ranking.ts';

function batting(pa: number, hits: number): CareerBatting {
  return {
    games: 1,
    atBats: pa,
    runs: 0,
    hits,
    runsBattedIn: 0,
    walks: 0,
    strikeouts: 0,
    homeRuns: 0,
    totalBases: hits,
    plateAppearances: pa,
    hitByPitch: 0,
    sacrificeFlies: 0,
    sacrificeBunts: 0,
    groundedIntoDoublePlay: 0,
    stolenBases: 0,
    caughtStealing: 0,
    doubles: 0,
    triples: 0,
  };
}
function contribution(
  id: string,
  pa: number,
  hits: number,
  leagueId = 'a',
  tier: HonorContribution['tier'] = 'sun',
): HonorContribution {
  return {
    playerId: id,
    seasonId: leagueId,
    leagueId,
    tier,
    ecosystem: 'default',
    side: 'home',
    phase: 'regular',
    credits: { batting: batting(pa, hits), pitching: null, fielding: [] },
  };
}
it('requires five qualified peers and records both scopes for a winner', () => {
  const list = Array.from({ length: 5 }, (_, i) => contribution('p' + i, 100, i * 10));
  expect(rankWorldHonors([{ id: 'g', contributions: list.slice(0, 4) }]).overall?.batting).toEqual(
    [],
  );
  const ranks = rankWorldHonors([{ id: 'g', contributions: list }]);
  expect(ranks.overall?.batting?.[0]?.playerId).toBe('p4');
  expect(ranks['ecosystem:default']?.batting).toEqual(ranks.overall?.batting);
});
it('weights cross-league batting by raw exposure and freezes the tier per contribution', () => {
  const a = Array.from({ length: 5 }, (_, i) => contribution('p' + i, 100, i * 10, 'a'));
  const b = Array.from({ length: 5 }, (_, i) =>
    contribution('p' + i, 1000, (4 - i) * 100, 'b', 'moon'),
  );
  const ranks = rankWorldHonors([
    { id: 'a', contributions: a },
    { id: 'b', contributions: b },
  ]);
  const p = ranks.overall?.batting?.find((e) => e.playerId === 'p0');
  expect(p).toBeDefined();
  expect(p?.weight).toBe(1100);
  expect(p?.score).toBeCloseTo((0 * 100 + 85 * 1000) / 1100);
  const mixed = rankWorldHonors([
    { id: 'a', contributions: a },
    { id: 'b', contributions: a.map((c) => ({ ...c, tier: 'moon' as const })) },
  ]);
  expect(mixed.overall?.batting?.[0]?.score).toBeCloseTo(92.5);
});
