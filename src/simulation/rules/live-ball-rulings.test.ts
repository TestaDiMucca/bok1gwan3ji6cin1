import { expect, it } from 'vitest';
import { finalizeLiveBall, type TimedPlayAction } from './live-ball-rulings.ts';

const context = { batterId: 'b', bases: ['r1', 'r2', 'r3'] as const, outs: 2 };
const run = (playerId: string, atMs: number): TimedPlayAction => ({
  atMs,
  action: { type: 'run', playerId },
});
const out = (
  playerId: string,
  atMs: number,
  base: 2 | 3 | 4,
  appeal?: 'retouch' | 'missedBase',
): TimedPlayAction => ({
  atMs,
  action: { type: 'out', playerId, base, kind: 'tag' },
  ...(appeal && { appeal }),
});

it('credits a run only before a third tag, including equal-time actions', () => {
  const resolve = (time: number) =>
    finalizeLiveBall(
      'flyout',
      context,
      [null, null, null],
      [run('r3', time), out('r2', 1000, 3)],
      [],
    );
  expect(resolve(999).scoredPlayerIds).toEqual(['r3']);
  expect(resolve(1000).scoredPlayerIds).toEqual([]);
  expect(resolve(1001).scoredPlayerIds).toEqual([]);
});

it('uses a timely advantageous appeal without crediting a fourth out', () => {
  const play = finalizeLiveBall(
    'single',
    context,
    ['b', 'r1', 'r2'],
    [run('r3', 500), out('r1', 800, 2), out('r2', 1200, 3, 'missedBase')],
    [],
  );
  expect(play.outsRecorded).toBe(1);
  expect(play.retirements).toEqual([{ playerId: 'r2', base: 3 }]);
  expect(play.scoredPlayerIds).toEqual([]);
});

it('nullifies following runs on a third-out retouch appeal', () => {
  const play = finalizeLiveBall(
    'flyout',
    context,
    [null, null, null],
    [run('r2', 500), out('r3', 1000, 3, 'retouch')],
    [],
  );
  expect(play.scoredPlayerIds).toEqual([]);
  const following = finalizeLiveBall(
    'flyout',
    context,
    [null, null, null],
    [run('r3', 500), out('r1', 1000, 2, 'retouch')],
    [],
  );
  expect(following.scoredPlayerIds).toEqual(['r3']);
});

it('removes a force after the batter is retired', () => {
  const play = finalizeLiveBall(
    'groundout',
    { ...context, outs: 0 },
    ['b', 'r1', 'r2'],
    [
      { atMs: 100, action: { type: 'out', playerId: 'b', base: 1, kind: 'batterBeforeFirst' } },
      { atMs: 200, action: { type: 'out', playerId: 'r1', base: 2, kind: 'force' } },
    ],
    [],
  );
  expect(play.outsRecorded).toBe(1);
});
