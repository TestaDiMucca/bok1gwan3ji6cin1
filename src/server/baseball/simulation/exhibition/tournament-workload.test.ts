import { expect, it } from 'vitest';
import type { GameResult, PitchingAppearance } from '#models/game-result';
import type { ClubInjury } from '#models/league/league';
import type { FrozenManagerStrategy } from '#models/league/manager-strategy';
import type { LineupPlayer } from '#models/exhibition';
import { canStart } from '#server/baseball/league/workload/rotation-workload';
import { advanceClubWorkload, type ClubGameRecord } from './tournament-workload.ts';

const appearance = (playerId: string, started: boolean, pitches: number) =>
  ({ playerId, started, pitches, outs: 3, details: {} }) as unknown as PitchingAppearance;
const player = (id: string, position: string) => ({ id, position }) as LineupPlayer;

function record(
  appearances: PitchingAppearance[],
  extra: Partial<ClubGameRecord> = {},
  options: { fielding?: unknown[]; forfeit?: unknown; injuries?: unknown[] } = {},
): ClubGameRecord {
  const unplayed = options.forfeit !== undefined;
  const result = {
    plays: [],
    forfeit: options.forfeit,
    injuries: options.injuries,
    away: {
      pitching: { pitches: unplayed ? 0 : 90 },
      pitchingAppearances: appearances,
      fielding: options.fielding ?? [],
    },
    home: { pitching: { pitches: 0 } },
  } as unknown as GameResult;
  return { lineup: [], result, side: 'away', ...extra };
}

const strategy = {
  policy: { minimumPA: 1, tuning: { rotation: {} } },
  plan: { rotation: [], nextDue: ['a', 'b', 'c'], completedGames: 0, changedAt: {} },
  pitchingPlan: { dueId: 'a' },
  injuredPitchers: [],
} as unknown as FrozenManagerStrategy;

const pregameForfeit = { losingSide: 'away', stage: 'pregame', countsStats: false };

it('puts a skipped due starter ahead of the pitcher who started', () => {
  const next = advanceClubWorkload({ strategy }, [
    record([appearance('b', true, 90)], { strategy }),
  ]).strategy!;
  expect(next.plan.nextDue).toEqual(['a', 'c', 'b']);
  expect(next.plan.deferredStarts).toEqual({ a: 1 });
  expect(next.plan.completedGames).toBe(1);
});

it('ages frozen pitch counts out of the three-game window', () => {
  const pitchGames = [new Map([['x', 30]]), new Map([['x', 20]]), new Map([['x', 10]])];
  const game = () => record([appearance('b', true, 90)]);
  const after = (games: ClubGameRecord[]) =>
    advanceClubWorkload({ pitchGames }, games).recentPitches!;
  expect(after([]).get('x')).toBe(60);
  expect(after([game()]).get('x')).toBe(50);
  expect(after([game(), game()]).get('x')).toBe(30);
  expect(after([game(), game(), game()]).get('x')).toBeUndefined();
});

it('uses only the latest four games for catcher outs', () => {
  const recent = new Map([
    ['p1', { consecutiveStarts: 2, consecutiveFieldStarts: 2, consecutiveCatcherStarts: 0 }],
  ]);
  const base = {
    lineupWorkload: { recent, seasonBatting: new Map(), scheduledBreak: true },
    catcherGames: { complete: true, byPlayer: new Map([['p1', [10, 0, 5, 7]]]) },
  };
  const game = (outs: number) =>
    record(
      [],
      { lineup: [player('p1', 'C')] },
      { fielding: [{ playerId: 'p1', position: 'C', outs }] },
    );
  const outs = (games: ClubGameRecord[]) =>
    advanceClubWorkload(base, games).lineupWorkload!.recent.get('p1');
  expect(outs([game(27)])).toMatchObject({
    catcherOuts: 27 + 10 + 0 + 5,
    consecutiveCatcherStarts: 1,
  });
  expect(outs([game(1), game(2), game(3), game(4), game(5)])?.catcherOuts).toBe(2 + 3 + 4 + 5);
  expect(advanceClubWorkload(base, [game(27)]).lineupWorkload!.scheduledBreak).toBeUndefined();
});

it('counts earlier catching by a catcher who missed the latest frozen game', () => {
  const base = {
    lineupWorkload: { recent: new Map(), seasonBatting: new Map() },
    catcherGames: { complete: true, byPlayer: new Map([['backup', [0, 27, 27, 27]]]) },
  };
  const game = record(
    [],
    { lineup: [player('backup', 'C')] },
    {
      fielding: [{ playerId: 'backup', position: 'C', outs: 27 }],
    },
  );
  expect(advanceClubWorkload(base, [game]).lineupWorkload!.recent.get('backup')?.catcherOuts).toBe(
    27 + 0 + 27 + 27,
  );
});

it('carries pitching rest and lineup starts through completed games', () => {
  const policy = {
    longOutingPitches: 40,
    minimumStartGap: 4,
    minimumStartHours: 96,
    minimumReliefGap: 2,
    minimumReliefHours: 48,
    protectNext: 2,
  };
  const base = {
    rotationWorkload: {
      policy,
      outings: new Map([['x', { gamesAgo: 1, at: null, started: true }]]),
    },
    lineupWorkload: {
      recent: new Map([
        ['p1', { consecutiveStarts: 2, consecutiveFieldStarts: 2, consecutiveCatcherStarts: 0 }],
        ['p2', { consecutiveStarts: 4, consecutiveFieldStarts: 4, consecutiveCatcherStarts: 0 }],
      ]),
      seasonBatting: new Map(),
    },
  };
  const next = advanceClubWorkload(base, [
    record([appearance('b', true, 90)], { lineup: [player('p1', 'C'), player('p3', 'DH')] }),
  ]);
  expect(next.rotationWorkload!.outings.get('x')?.gamesAgo).toBe(2);
  expect(canStart('b', next.rotationWorkload!)).toBe(false);
  const recent = next.lineupWorkload!.recent;
  expect(recent.get('p1')).toMatchObject({ consecutiveStarts: 3, consecutiveCatcherStarts: 1 });
  expect(recent.get('p2')).toMatchObject({ consecutiveStarts: 0, consecutiveFieldStarts: 0 });
  expect(recent.get('p3')).toMatchObject({ consecutiveStarts: 1, consecutiveFieldStarts: 0 });
});

it('ignores a pregame forfeit for manager games and lineup starts', () => {
  const forfeit = record(
    [],
    { strategy, lineup: [player('p1', 'C')] },
    { forfeit: pregameForfeit },
  );
  const base = {
    strategy,
    lineupWorkload: {
      recent: new Map([
        ['p1', { consecutiveStarts: 2, consecutiveFieldStarts: 2, consecutiveCatcherStarts: 0 }],
      ]),
      seasonBatting: new Map(),
    },
  };
  const next = advanceClubWorkload(base, [forfeit]);
  expect(next.strategy!.plan).toEqual(strategy.plan);
  expect(next.lineupWorkload!.recent.get('p1')?.consecutiveStarts).toBe(2);
});

it('keeps injured players unavailable until their games out have passed', () => {
  const injury = (playerId: string) => ({ side: 'away', playerId, gamesOut: 2 });
  const roster = [{ id: 'a', firstName: 'A', lastName: 'A', name: 'A', position: 'P' }];
  const frozen = {
    id: 'i1',
    firstName: 'I',
    lastName: 'I',
    name: 'I',
    position: 'P',
    gamesRemaining: 3,
  } as ClubInjury;
  const base = { strategy, injuredList: [frozen] };
  const game = (injured = false) => record([], {}, { injuries: injured ? [injury('a')] : [] });
  const ids = (count: number) => {
    const next = advanceClubWorkload(base, [game(true), ...Array(count - 1).fill(game())], roster);
    return [next.injuredList!.map(({ id }) => id), next.strategy!.injuredPitchers];
  };
  expect(ids(1)).toEqual([
    ['i1', 'a'],
    ['i1', 'a'],
  ]);
  expect(ids(2)).toEqual([
    ['i1', 'a'],
    ['i1', 'a'],
  ]);
  expect(ids(3)).toEqual([[], []]);
});
