import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ActiveFielders, IncidentDetail, PlateAppearanceEvent } from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import { createFieldingScorecard } from '#simulation/scoring/fielding-scorecard';

const pitcherId = exhibitionFixture.home.startingPitcher.id;
const runner = exhibitionFixture.away.lineup[0].id;
const players = Object.fromEntries(
  exhibitionFixture.home.lineup
    .filter(({ position }) => position !== 'DH')
    .map(({ position, id }) => [position, id]),
);
const fielders = { ...players, P: pitcherId } as ActiveFielders;
const initial = { inning: 1, batting: 'away', pitcherId, defense: [] } as const;

function makeScore() {
  const score = createScorecard(exhibitionFixture, 4);
  const play: PlateAppearanceEvent = {
    inning: 1,
    batting: 'away',
    batterId: runner,
    outcome: 'walk',
    outsRecorded: 0,
    scoredPlayerIds: [],
    pitches: [],
    runners: [],
    defense: [],
  };
  score.record(
    play,
    {
      basesBefore: [null, null, null],
      basesAfter: [runner, null, null],
      outsBefore: 0,
      reconstruct: () => ({ bases: [runner, null, null], outsRecorded: 0, scoredPlayerIds: [] }),
    },
    pitcherId,
  );
  return score;
}

it('credits wild pitch, balk and passed ball without a pitch or RBI, with PB run unearned', () => {
  const score = makeScore();
  const wp: IncidentDetail = {
    ...initial,
    kind: 'wildPitch',
    charge: 'wildPitch',
    actions: [{ type: 'advance', runnerId: runner, from: 1, to: 2 }],
  };
  const balk: IncidentDetail = {
    ...initial,
    kind: 'balk',
    charge: 'balk',
    actions: [{ type: 'advance', runnerId: runner, from: 2, to: 3 }],
  };
  const pb: IncidentDetail = {
    ...initial,
    kind: 'passedBall',
    charge: 'passedBall',
    actions: [{ type: 'advance', runnerId: runner, from: 3, to: 4 }],
  };
  score.recordIncident(wp, [runner, null, null], [null, runner, null], []);
  score.recordIncident(balk, [null, runner, null], [null, null, runner], []);
  score.recordIncident(pb, [null, null, runner], [null, null, null], [runner]);
  const box = score.boxScore();
  expect(box.away.runs).toBe(1);
  expect(box.away.innings[0]).toBe(1);
  expect(box.away.batting[0]).toMatchObject({ playerId: runner, runs: 1, runsBattedIn: 0 });
  expect(box.home).toMatchObject({
    pitching: { runs: 1, pitches: 0 },
    pitchingAppearances: [{ details: { earnedRuns: 0, wildPitches: 1, balks: 1 } }],
    details: { scoringVersion: 4, pitching: { wildPitches: 1, balks: 1 } },
  });
});

it('records catcher passed ball and pickoff putout/assist without a pitch', () => {
  const fielding = createFieldingScorecard({ away: fielders, home: fielders });
  const pb: IncidentDetail = {
    ...initial,
    kind: 'passedBall',
    charge: 'passedBall',
    actions: [],
    defense: [],
  };
  fielding.recordIncident(pb, fielders);
  const pickoff: IncidentDetail = {
    ...initial,
    kind: 'pickoff',
    actions: [{ type: 'out', runnerId: runner, from: 1, at: 1 }],
    defense: [
      { fielder: 'P', at: { kind: 'position' } },
      { fielder: '1B', at: { kind: 'base', base: 1 }, retires: runner },
    ],
  };
  fielding.recordIncident(pickoff, fielders);
  expect(fielding.lines('home')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ position: 'C', passedBalls: 1, outs: 1 }),
      expect.objectContaining({ position: 'P', assists: 1 }),
      expect.objectContaining({ position: '1B', putouts: 1 }),
    ]),
  );
  const score = makeScore();
  score.recordIncident(pickoff, [runner, null, null], [null, null, null], []);
  expect(score.boxScore().home).toMatchObject({
    pitching: { outs: 1, pitches: 0 },
    pitchingAppearances: [{ details: { pickoffs: 1 } }],
  });
  expect(() =>
    createScorecard(exhibitionFixture, 3).recordIncident(
      pickoff,
      [runner, null, null],
      [null, null, null],
      [],
    ),
  ).toThrow();
});
