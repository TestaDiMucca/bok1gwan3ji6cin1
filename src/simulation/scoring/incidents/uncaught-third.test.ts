import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ActiveFielders, GamePitchEvent, PlateAppearanceEvent } from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import { createFieldingScorecard, fieldingBoxScore } from '#simulation/scoring/fielding-scorecard';

const pitcher = exhibitionFixture.home.startingPitcher.id;
const [batter, next] = exhibitionFixture.away.lineup;
const fielders = {
  ...Object.fromEntries(
    exhibitionFixture.home.lineup
      .filter(({ position }) => position !== 'DH')
      .map(({ position, id }) => [position, id]),
  ),
  P: pitcher,
} as ActiveFielders;

function thirdStrike(charge: 'wildPitch' | 'passedBall'): PlateAppearanceEvent {
  return {
    inning: 1,
    batting: 'away',
    batterId: batter.id,
    outcome: 'strikeout',
    outsRecorded: 0,
    scoredPlayerIds: [],
    pitches: [],
    runners: [],
    defense: [],
    uncaughtThirdStrike: { batterReached: true, charge },
  };
}

it.each(['wildPitch', 'passedBall'] as const)(
  'scores an uncaught third strike with batter safe on %s',
  (charge) => {
    const score = createScorecard(exhibitionFixture, 4);
    const play = thirdStrike(charge);
    score.record(
      play,
      {
        basesBefore: [null, null, null],
        basesAfter: [batter.id, null, null],
        outsBefore: 0,
        reconstruct: () => ({
          bases: [null, null, null],
          outsRecorded: 1,
          scoredPlayerIds: [],
          outcome: 'strikeout',
        }),
      },
      pitcher,
    );
    const hit: PlateAppearanceEvent = {
      inning: 1,
      batting: 'away',
      batterId: next.id,
      outcome: 'homeRun',
      outsRecorded: 0,
      scoredPlayerIds: [batter.id, next.id],
      pitches: [],
      runners: [],
      defense: [],
    };
    score.record(
      hit,
      {
        basesBefore: [batter.id, null, null],
        basesAfter: [null, null, null],
        outsBefore: 0,
        reconstruct: () => ({
          bases: [null, null, null],
          outsRecorded: 0,
          scoredPlayerIds: [next.id],
          outcome: 'homeRun',
        }),
      },
      pitcher,
    );
    const box = score.boxScore();
    expect(box.away.batting[0]).toMatchObject({ atBats: 1, strikeouts: 1, runs: 1 });
    expect(box.home.pitching).toMatchObject({ outs: 0, strikeouts: 1, runs: 2 });
    expect(box.home.pitchingAppearances![0].details.earnedRuns).toBe(
      charge === 'passedBall' ? 1 : 2,
    );
  },
);

it('credits the recorded fielder rather than an automatic catcher putout on an uncaught third strike', () => {
  const score = createFieldingScorecard({ away: fielders, home: fielders });
  const play = {
    ...thirdStrike('wildPitch'),
    outsRecorded: 1,
    uncaughtThirdStrike: { batterReached: false, charge: 'wildPitch' as const },
    defense: [
      { fielder: 'C' as const, at: { kind: 'position' as const } },
      {
        fielder: '1B' as const,
        at: { kind: 'base' as const, base: 1 as const },
        retires: batter.id,
      },
    ],
  };
  const event: GamePitchEvent = {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: batter.id,
    pitcherId: pitcher,
    fielders,
    pitch: {
      kind: 'fastball',
      velocity: 90,
      x: 0,
      y: 0,
      outcome: 'swingingStrike',
      countBefore: { balls: 0, strikes: 2 },
    },
    play,
  };
  score.record(event);
  expect(score.lines('home')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ position: 'C', putouts: 0, assists: 1 }),
      expect.objectContaining({ position: '1B', putouts: 1 }),
    ]),
  );
});

it('records a pre-pitch pickoff through the box wrapper exactly once', () => {
  const render = fieldingBoxScore(true, { away: fielders, home: fielders });
  const incident = {
    kind: 'pickoff' as const,
    inning: 1,
    batting: 'away' as const,
    pitcherId: pitcher,
    actions: [{ type: 'out' as const, runnerId: batter.id, from: 1 as const, at: 1 as const }],
    defense: [
      { fielder: 'P' as const, at: { kind: 'position' as const } },
      {
        fielder: '1B' as const,
        at: { kind: 'base' as const, base: 1 as const },
        retires: batter.id,
      },
    ],
  };
  const event = {
    type: 'prePitch' as const,
    sequence: 1,
    inning: 1,
    batting: 'away' as const,
    batterId: next.id,
    pitcherId: pitcher,
    fielders,
    incident,
  };
  const box = render(createScorecard(exhibitionFixture, 4).boxScore(), event);
  expect(box.home.fielding).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ position: 'P', assists: 1, outs: 1 }),
      expect.objectContaining({ position: '1B', putouts: 1, outs: 1 }),
    ]),
  );
});

it('records a passed ball on a strikeout event without duplicating the putout', () => {
  const render = fieldingBoxScore(true, { away: fielders, home: fielders });
  const touch = [
    { fielder: 'C' as const, at: { kind: 'position' as const } },
    { fielder: '1B' as const, at: { kind: 'base' as const, base: 1 as const }, retires: batter.id },
  ];
  const play: PlateAppearanceEvent = {
    ...thirdStrike('passedBall'),
    outsRecorded: 1,
    defense: touch,
    uncaughtThirdStrike: { batterReached: false, charge: 'passedBall' },
  };
  const event: GamePitchEvent = {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: batter.id,
    pitcherId: pitcher,
    fielders,
    pitch: {
      kind: 'fastball',
      velocity: 90,
      x: 0,
      y: 0,
      outcome: 'swingingStrike',
      countBefore: { balls: 0, strikes: 2 },
    },
    play,
    incident: {
      kind: 'uncaughtThirdStrike',
      inning: 1,
      batting: 'away',
      pitcherId: pitcher,
      catcherId: fielders.C,
      batterId: batter.id,
      charge: 'passedBall',
      actions: [{ type: 'out', runnerId: batter.id, from: 0, at: 1 }],
      defense: touch,
    },
  };
  const box = render(createScorecard(exhibitionFixture, 4).boxScore(), event);
  expect(box.home.fielding).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ position: 'C', assists: 1, passedBalls: 1, outs: 1 }),
      expect.objectContaining({ position: '1B', putouts: 1, outs: 1 }),
    ]),
  );
});

it('credits a committed home steal on an uncaught third strike once', () => {
  const score = createScorecard(exhibitionFixture, 4);
  const runner = next.id;
  score.record(
    {
      ...thirdStrike('wildPitch'),
      batterId: runner,
      outcome: 'triple',
      scoredPlayerIds: [],
      uncaughtThirdStrike: undefined,
    },
    {
      basesBefore: [null, null, null],
      basesAfter: [null, null, runner],
      outsBefore: 0,
      reconstruct: () => ({ bases: [null, null, runner], outsRecorded: 0, scoredPlayerIds: [] }),
    },
    pitcher,
  );
  const play: PlateAppearanceEvent = {
    ...thirdStrike('wildPitch'),
    scoredPlayerIds: [runner],
    uncaughtThirdStrike: { batterReached: true, charge: 'wildPitch', homeStealRunnerId: runner },
  };
  score.record(
    play,
    {
      basesBefore: [null, null, runner],
      basesAfter: [batter.id, null, null],
      outsBefore: 0,
      reconstruct: () => ({
        bases: [batter.id, null, null],
        outsRecorded: 0,
        scoredPlayerIds: [runner],
      }),
    },
    pitcher,
  );
  const box = score.boxScore();
  expect(box.away.batting.find(({ playerId }) => playerId === runner)?.runs).toBe(1);
  expect(box.away.details?.batting[runner]).toMatchObject({ stolenBases: 1, caughtStealing: 0 });
  const fielding = createFieldingScorecard({ away: fielders, home: fielders }, undefined, true);
  const event: GamePitchEvent = {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: batter.id,
    pitcherId: pitcher,
    fielders,
    play,
    pitch: {
      kind: 'fastball',
      velocity: 90,
      x: 0,
      y: 0,
      outcome: 'swingingStrike',
      countBefore: { balls: 0, strikes: 2 },
    },
  };
  fielding.record(event);
  expect(fielding.lines('home').find(({ position }) => position === 'C')?.stolenBasesAllowed).toBe(
    1,
  );
});
