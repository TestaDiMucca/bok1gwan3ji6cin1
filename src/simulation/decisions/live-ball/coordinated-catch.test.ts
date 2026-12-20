import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV23 } from '#data/simulation/profiles/slice1/standard-v23';
import type { BattedBall } from '#models/game-result';
import { coordinateCatch } from './coordinated-catch.ts';

const contact: BattedBall = {
  x: 0,
  y: 0.85,
  kind: 'flyBall',
  launchAngle: 35,
  fielder: 'CF',
  fielding: {
    fielder: 'CF',
    reactionMs: 200,
    arrivalMs: 2700,
    ballArrivalMs: 3000,
    possessionMs: 3000,
  },
};
const input = {
  outcome: 'flyout' as const,
  contact,
  context: { batterId: 'b', bases: ['r1', 'r2', 'r3'] as const, outs: 0 },
  offense: exhibitionFixture.away,
  defense: exhibitionFixture.home,
};
const draw = (stage: string) => () => (stage.includes('juggle') || stage.includes('leave') ? 1 : 0);
const slowThrow = {
  ...standardV23.v3,
  forceRace: { ...standardV23.v3.forceRace, throwSpeed: 0.001 },
};

it('coordinates occupied destinations from lead to trailing runner', () => {
  const result = coordinateCatch(input, slowThrow, draw)!;
  expect(result.play.scoredPlayerIds).toEqual(['r3']);
  expect(result.play.bases).toEqual([null, 'r1', 'r2']);
  expect(result.play.outcome).toBe('sacrificeFly');
  expect(result.contact.motion).toHaveLength(1);
  expect(result.play.liveBallRulings?.filter(({ kind }) => kind === 'baseTouch')).toHaveLength(3);
});

it('records a catch and two retouch appeals without a fourth out', () => {
  const result = coordinateCatch(
    input,
    standardV23.v3,
    (stage) => () => (stage.includes('juggle') ? 1 : 0),
  )!;
  expect(result.play.outsRecorded).toBe(3);
  expect(result.play.outcome).toBe('triplePlay');
  expect(result.play.liveBallRulings?.filter(({ kind }) => kind === 'appeal')).toHaveLength(2);
  expect(result.play.liveBallDefense?.filter(({ retires }) => retires)).toHaveLength(3);
});

it('credits a line-drive catch and two separate tags', () => {
  const result = coordinateCatch(
    { ...input, outcome: 'lineout', contact: { ...contact, kind: 'lineDrive' } },
    standardV23.v3,
    draw,
  )!;
  expect(result.play.outcome).toBe('triplePlay');
  expect(result.play.liveBallRulings?.filter(({ kind }) => kind === 'tag')).toHaveLength(2);
  expect(result.play.liveBallDefense?.filter(({ retires }) => retires)).toHaveLength(3);
});

it('allows a retouch appeal after an apparent third out to cancel a run', () => {
  const [trailer, middle, leader] = exhibitionFixture.away.lineup;
  const offense = {
    ...exhibitionFixture.away,
    lineup: exhibitionFixture.away.lineup.map((player) => ({
      ...player,
      traits: { ...player.traits, speed: player.id === leader.id ? 1 : -1 },
    })),
  };
  const tuning = {
    ...standardV23.v3,
    forceRace: { ...standardV23.v3.forceRace, speedEffect: 0.5, throwSpeed: 0.18 },
  };
  const result = coordinateCatch(
    {
      ...input,
      offense,
      context: { batterId: 'b', bases: [trailer.id, middle.id, leader.id], outs: 1 },
    },
    tuning,
    (stage) => () =>
      stage.includes('juggle') || (stage.includes('leave') && !stage.endsWith('3')) ? 1 : 0,
  )!;
  expect(result.play.liveBallRulings?.some(({ reason }) => reason === 'retouch')).toBe(true);
  expect(result.play.scoredPlayerIds).toEqual([]);
  expect(result.play.outsRecorded).toBe(2);
});

it('distinguishes a dropped infield fly from a secure catch', () => {
  const result = coordinateCatch(
    {
      ...input,
      outcome: 'infieldFly',
      contact: {
        ...contact,
        kind: 'popup',
        fielder: 'SS',
        infieldFlyDropped: true,
        fielding: { ...contact.fielding!, fielder: 'SS' },
      },
    },
    slowThrow,
    draw,
  )!;
  expect(result.play.outcome).toBe('infieldFly');
  expect(result.play.outsRecorded).toBe(1);
  expect(result.contact.infieldFlyError).toBe(true);
  expect(result.play.liveBallRulings?.some(({ kind }) => kind === 'secureCatch')).toBe(false);
});

it('scores an eligible caught foul as a sacrifice fly and leaves infield catches as outs', () => {
  const foul = coordinateCatch({ ...input, outcome: 'foulOut' }, slowThrow, draw)!;
  expect(foul.play.outcome).toBe('sacrificeFly');
  expect(foul.contact.foul).toBe(true);
  const infield = coordinateCatch(
    {
      ...input,
      contact: {
        ...contact,
        x: 0.2,
        y: 0.3,
        fielder: 'SS',
        fielding: { ...contact.fielding!, fielder: 'SS' },
      },
    },
    slowThrow,
    draw,
  )!;
  expect(infield.play.outcome).toBe('flyout');
  expect(infield.play.scoredPlayerIds).toEqual(['r3']);
});

it('retains legacy behavior when the policy or timing is absent', () => {
  expect(
    coordinateCatch(input, { ...standardV23.v3, coordinatedAir: undefined }, draw),
  ).toBeUndefined();
  expect(coordinateCatch({ ...input, contact: undefined }, standardV23.v3, draw)).toBeUndefined();
});
