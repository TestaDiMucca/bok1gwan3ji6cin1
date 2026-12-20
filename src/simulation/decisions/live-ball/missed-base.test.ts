import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV23 } from '#data/simulation/profiles/slice1/standard-v23';
import { appealMissedBase } from './missed-base.ts';

const contact = {
  x: 0,
  y: 0.8,
  kind: 'flyBall' as const,
  launchAngle: 25,
  fielder: 'CF' as const,
  fielding: {
    fielder: 'CF' as const,
    reactionMs: 200,
    arrivalMs: 3000,
    ballArrivalMs: 2800,
    possessionMs: 3200,
  },
};
const draw = () => () => 0;

it('scores a forced missed base on appeal as a fielder choice', () => {
  const result = appealMissedBase(
    { outcome: 'single', bases: ['b', 'r1', null], outsRecorded: 0, scoredPlayerIds: [] },
    contact,
    { batterId: 'b', bases: ['r1', null, null], outs: 0 },
    exhibitionFixture.away,
    exhibitionFixture.home,
    standardV23.v3,
    draw,
  )!;
  expect(result.play.outcome).toBe('fieldersChoice');
  expect(result.play.actions).toContainEqual({
    type: 'out',
    playerId: 'r1',
    base: 2,
    kind: 'force',
  });
});

it('retains a hit for a nonforced missed base and leaves unappealed plays alone', () => {
  const play = {
    outcome: 'single' as const,
    bases: ['b', null, 'r2'] as const,
    outsRecorded: 0,
    scoredPlayerIds: [],
  };
  const context = { batterId: 'b', bases: [null, 'r2', null] as const, outs: 1 };
  const result = appealMissedBase(
    play,
    contact,
    context,
    exhibitionFixture.away,
    exhibitionFixture.home,
    standardV23.v3,
    draw,
  )!;
  expect(result.play.outcome).toBe('single');
  expect(result.play.actions).toContainEqual({ type: 'out', playerId: 'r2', base: 3, kind: 'tag' });
  expect(
    appealMissedBase(
      play,
      contact,
      context,
      exhibitionFixture.away,
      exhibitionFixture.home,
      standardV23.v3,
      () => () => 1,
    ),
  ).toBeUndefined();
});
