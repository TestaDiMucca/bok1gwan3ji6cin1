import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { GameEvent, GamePitchEvent, GamePosition, RunnerPlayEvent } from '#models/game-result';
import { openingPosition } from '#simulation/game';
import { calibrationEventCounts, recordCalibrationEvent } from './calibration-events.ts';
import { createPitchDiagnostics } from './pitch-diagnostics.ts';

it('counts additional steals and separates pre-pitch incidents from pitches', () => {
  const offense = exhibitionFixture.away;
  const before: GamePosition = {
    ...openingPosition(exhibitionFixture, 9),
    bases: [offense.lineup[0].id, offense.lineup[1].id, null],
  };
  const steal: RunnerPlayEvent = {
    inning: 1,
    batting: 'away',
    runnerId: offense.lineup[1].id,
    from: 2,
    to: 3,
    outcome: 'stolenBase',
    thrown: true,
    defense: [],
    afterPlateAppearances: 0,
  };
  const pitch: GameEvent = {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: offense.lineup[2].id,
    pitch: {
      kind: 'fastball',
      velocity: 93,
      x: 0,
      y: 0,
      outcome: 'ball',
      countBefore: { balls: 0, strikes: 2 },
    },
    runnerPlay: steal,
    runnerPlays: [
      { ...steal, runnerId: offense.lineup[0].id, from: 1, to: 2, outcome: 'caughtStealing' },
    ],
  };
  const incident: GameEvent = {
    type: 'prePitch',
    sequence: 2,
    inning: 1,
    batting: 'away',
    batterId: offense.lineup[2].id,
    pitcherId: 'pitcher',
    fielders: {},
    incident: {
      kind: 'pickoffError',
      inning: 1,
      batting: 'away',
      pitcherId: 'pitcher',
      charge: 'throwingError',
      actions: [],
      defense: [],
    },
  };
  const counts = calibrationEventCounts();
  recordCalibrationEvent(counts, before, pitch, offense);
  recordCalibrationEvent(counts, before, incident, offense);
  expect(counts).toMatchObject({
    pitches: 1,
    stealAttempts: 2,
    stolenBases: 1,
    caughtStealing: 1,
    takenPitchStealOpportunities: 1,
    stealThirdOpportunities: 1,
    stealSecondAttempts: 1,
    stealSecondFollowers: 1,
    stealThirdAttempts: 1,
    stealThirdSuccesses: 1,
    runnerOnBasePitches: 1,
    twoStrikePitches: 1,
    pickoffAttempts: 1,
    pickoffErrors: 1,
    pickoffOuts: 0,
  });
});

it('counts charged loose pitches separately from strike-three opportunities', () => {
  const offense = exhibitionFixture.away;
  const before = {
    ...openingPosition(exhibitionFixture, 9),
    bases: [offense.lineup[0].id, null, null] as [string, null, null],
  };
  const event: GamePitchEvent = {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: offense.lineup[1].id,
    pitch: {
      kind: 'fastball',
      velocity: 93,
      x: 0,
      y: 0,
      outcome: 'swingingStrike',
      countBefore: { balls: 0, strikes: 2 },
    },
    play: {
      inning: 1,
      batting: 'away',
      batterId: offense.lineup[1].id,
      outcome: 'strikeout',
      outsRecorded: 0,
      scoredPlayerIds: [],
      pitches: [],
      runners: [],
      defense: [],
      uncaughtThirdStrike: { batterReached: true, charge: 'passedBall' },
    },
    incident: {
      kind: 'uncaughtThirdStrike',
      inning: 1,
      batting: 'away',
      pitcherId: 'pitcher',
      batterReached: true,
      uncaughtThirdFailure: 'passedBall',
      charge: 'passedBall',
      actions: [],
      defense: [],
    },
  };
  const counts = calibrationEventCounts();
  recordCalibrationEvent(counts, before, event, offense);
  expect(counts).toMatchObject({
    pitches: 1,
    runnerOnBasePitches: 1,
    runnerOnLoosePitches: 1,
    strikeThreeOpportunities: 1,
    uncaughtThirdStrikes: 1,
    uncaughtThirdReaches: 1,
    wildPitches: 0,
    passedBalls: 1,
    uncaughtThirdPassedFailures: 1,
    runnerOnPassedBalls: 1,
  });
});

it('includes intentional pitches in primary steal opportunities', () => {
  const offense = exhibitionFixture.away;
  const before = {
    ...openingPosition(exhibitionFixture, 9),
    bases: [offense.lineup[0].id, null, null] as [string, null, null],
  };
  const event: GamePitchEvent = {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: offense.lineup[1].id,
    pitch: {
      kind: 'fastball',
      velocity: 93,
      x: 0,
      y: 0,
      outcome: 'ball',
      intentional: true,
      countBefore: { balls: 0, strikes: 0 },
    },
  };
  const counts = calibrationEventCounts();
  recordCalibrationEvent(counts, before, event, offense);
  expect(counts).toMatchObject({
    takenPitchStealOpportunities: 1,
    stealSecondOpportunities: 1,
    stealThirdOpportunities: 0,
  });
});

it('excludes caught fouls from fair contact and ground-ball counts', () => {
  const offense = exhibitionFixture.away;
  const before = openingPosition(exhibitionFixture, 9);
  const event: GamePitchEvent = {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: offense.lineup[0].id,
    pitch: {
      kind: 'fastball',
      velocity: 93,
      x: 0,
      y: 0,
      outcome: 'foul',
      countBefore: { balls: 0, strikes: 1 },
    },
    contact: { x: 0, y: 1, launchAngle: 60, kind: 'popup' },
  };
  const fair: GamePitchEvent = {
    ...event,
    pitch: { ...event.pitch, outcome: 'inPlay' },
    contact: { x: 0, y: 1, launchAngle: -10, kind: 'groundBall' },
  };
  const counts = calibrationEventCounts();
  const diagnostics = createPitchDiagnostics();
  for (const play of [event, fair]) {
    recordCalibrationEvent(counts, before, play, offense);
    diagnostics.recordContact(play);
  }
  expect(counts).toMatchObject({ pitches: 2, fairContacts: 1, groundBalls: 1 });
  expect(diagnostics.report().total).toMatchObject({ fairContacts: 1, groundBalls: 1 });
});
