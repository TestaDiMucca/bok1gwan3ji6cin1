import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import type { GamePitchEvent } from '#models/game-result';
import { openingPosition } from '#simulation/game';
import { createScorecard } from '#simulation/scoring/score-game';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createCalibrationDistributions, distribution } from './calibration-distributions.ts';
import { calibrationEventCounts, recordCalibrationEvent } from './calibration-events.ts';

it('interpolates qualified population percentiles and omits nonfinite observations', () => {
  expect(distribution([4, 1, 3, 2, NaN])).toEqual({
    count: 4,
    min: 1,
    p10: 1.3,
    p25: 1.75,
    median: 2.5,
    p75: 3.25,
    p90: 3.7,
    max: 4,
  });
  expect(distribution([])).toEqual({
    count: 0,
    min: null,
    p10: null,
    p25: null,
    median: null,
    p75: null,
    p90: null,
    max: null,
  });
});

it('counts steal attempts against registered eligible taken-pitch opportunities', () => {
  const offense = exhibitionFixture.away;
  const runnerId = offense.lineup[0].id;
  const before = {
    ...openingPosition(exhibitionFixture, 7),
    bases: [runnerId, null, null] as [string, null, null],
  };
  const event: GamePitchEvent = {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: offense.lineup[1].id,
    pitch: {
      kind: 'knuckleball',
      velocity: 73,
      x: 0,
      y: 0,
      outcome: 'ball',
      countBefore: { balls: 0, strikes: 0 },
    },
    runnerPlay: {
      inning: 1,
      batting: 'away',
      runnerId,
      from: 1,
      to: 2,
      outcome: 'stolenBase',
      thrown: true,
      defense: [],
      afterPlateAppearances: 0,
    },
  };
  const counts = calibrationEventCounts();
  recordCalibrationEvent(counts, before, event, offense);
  recordCalibrationEvent(
    counts,
    before,
    { ...event, runnerPlay: undefined, pitch: { ...event.pitch, outcome: 'foul' } },
    offense,
  );
  recordCalibrationEvent(
    counts,
    { ...before, bases: [runnerId, offense.lineup[2].id, offense.lineup[3].id] },
    { ...event, runnerPlay: undefined },
    offense,
  );
  expect(counts).toMatchObject({
    takenPitchStealOpportunities: 1,
    stealAttempts: 1,
    stolenBases: 1,
    knuckleballs: 3,
    pitches: 3,
  });
});

it('records half-inning modifier exposure, repeat short episodes and durable manager rates', () => {
  using db = openLeagueDatabase();
  const fixture = {
    ...exhibitionFixture,
    away: { ...exhibitionFixture.away, managerQuirks: [{ key: 'passive', strength: 1 }] as const },
  };
  const score = createScorecard(fixture, 3).boxScore();
  const box = {
    ...score,
    away: { ...score.away, innings: Array(9).fill(0), runs: 2 },
    home: { ...score.home, innings: [...Array(8).fill(0), null], runs: 3 },
  };
  const subjects = {
    team: {
      appearances: 0,
      cooldown: 10,
      modifiers: [{ kind: 'hot', magnitude: 0.1, remainingInnings: 27 }] as const,
    },
    player: {
      appearances: 0,
      cooldown: 0,
      modifiers: [{ kind: 'aggressive', magnitude: 0.1, remainingInnings: 4 }] as const,
    },
  };
  const analysis = {
    seasonId: 's',
    clubId: fixture.away.id,
    subjects,
    starts: {},
    samples: {},
    recommendations: [],
    pepTalkCooldown: 0,
  };
  const frozen = {
    fixture,
    pitchers: {
      away: [{ kind: 'fastball', velocity: 90 }],
      home: [{ kind: 'fastball', velocity: 90 }],
    } as const,
    tuning: standardV8,
    engine: 7 as const,
    analysis: { away: analysis, home: { ...analysis, clubId: fixture.home.id, subjects: {} } },
  };
  const moves = {
    away: { openingChanges: 2, tacticalMoves: 3, substitutions: 4, mandatoryChanges: 1 },
    home: { openingChanges: 0, tacticalMoves: 0, substitutions: 0, mandatoryChanges: 0 },
  };
  const collector = createCalibrationDistributions();
  collector.record(frozen, box, {}, moves);
  collector.record(
    {
      ...frozen,
      analysis: {
        ...frozen.analysis,
        away: {
          ...analysis,
          subjects: {
            ...subjects,
            team: {
              ...subjects.team,
              modifiers: [{ kind: 'hot', magnitude: 0.1, remainingInnings: 18.5 }],
            },
          },
        },
      },
    },
    box,
    {},
    moves,
  );
  const report = collector.report(db);
  expect(report.modifiers.team.hot).toMatchObject({ starts: 1, activeInnings: 17, dutyCycle: 1 });
  expect(report.modifiers.player.aggressive).toMatchObject({ starts: 2, activeInnings: 8 });
  expect(report.managers.find(({ personality }) => personality === 'passive')).toMatchObject({
    clubGames: 2,
    winRate: 0,
    openingChangesPerGame: 2,
    tacticalMovesPerGame: 3,
    substitutionsPerGame: 4,
  });
  expect(report.workloadInjuries).toBe(0);
});
