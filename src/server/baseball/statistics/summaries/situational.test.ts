import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type {
  GameEvent,
  GamePosition,
  GameResult,
  PlateAppearanceEvent,
} from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import { createSituationalTracker } from './situational.ts';

const batter = exhibitionFixture.away.lineup[0].id;
const position: GamePosition = {
  inning: 1,
  batting: 'away',
  batterId: batter,
  outs: 0,
  bases: ['a', 'b', 'c'],
  runs: { away: 0, home: 0 },
  count: { balls: 0, strikes: 0 },
};
const pitch = {
  kind: 'fastball',
  velocity: 90,
  x: 0,
  y: 0,
  outcome: 'inPlay',
  countBefore: { balls: 0, strikes: 0 },
} as const;
function event(
  outcome: PlateAppearanceEvent['outcome'],
  runners: PlateAppearanceEvent['runners'] = [],
): GameEvent {
  return {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: batter,
    pitch,
    pitcherId: exhibitionFixture.home.startingPitcher.id,
    play: {
      inning: 1,
      batting: 'away',
      batterId: batter,
      outcome,
      outsRecorded: 1,
      scoredPlayerIds: [],
      pitches: [pitch],
      runners,
      defense: [],
    },
  };
}
function result(): GameResult {
  return { ...createScorecard(exhibitionFixture, 3).boxScore(), plays: [] };
}

it('credits only the first completed appearance after entering as a pinch hitter', () => {
  const tracker = createSituationalTracker();
  const substitution = {
    team: 'away',
    outgoingId: 'starter',
    incomingId: batter,
    position: 'PH',
    reason: 'pinchHit',
  } as const;
  tracker.record({ ...event('single'), substitutions: [substitution] }, position, position);
  tracker.record(event('walk'), position, position);
  expect(tracker.finish(result()).away.batting[batter]?.ph).toBe(1);
});

it('tracks RISP hits and at-bats and charges stranded runners only on batter outs', () => {
  const tracker = createSituationalTracker();
  tracker.record(event('single'), position, position);
  tracker.record(event('walk'), position, position);
  tracker.record(
    event('sacrificeFly', [{ playerId: 'c', from: 3, to: 4, result: 'run' }]),
    position,
    position,
  );
  tracker.record(
    event('doublePlay', [
      { playerId: batter, from: 0, to: 1, result: 'out' },
      { playerId: 'a', from: 1, to: 2, result: 'out' },
    ]),
    position,
    position,
  );
  tracker.record(
    event('fieldersChoice', [{ playerId: batter, from: 0, to: 1, result: 'safe' }]),
    position,
    position,
  );
  expect(tracker.finish(result()).away.batting[batter]).toEqual({
    lob: 4,
    rispHits: 1,
    rispAb: 3,
    ph: 0,
  });
});

it('uses the final-pitch bases and excludes an unfinished plate appearance', () => {
  const tracker = createSituationalTracker();
  const empty = { ...position, bases: [null, null, null] as const };
  tracker.record(event('strikeout'), empty, empty);
  const incomplete = { ...event('strikeout'), play: undefined } as GameEvent;
  tracker.record(incomplete, position, position);
  expect(tracker.finish(result()).away.batting[batter]).toEqual({
    lob: 0,
    rispHits: 0,
    rispAb: 0,
    ph: 0,
  });
});

it('credits the last actual reliever and not a complete-game starter or an unused reliever', () => {
  const tracker = createSituationalTracker();
  const starter = exhibitionFixture.home.startingPitcher.id;
  const base = result();
  const line = base.home.pitchingAppearances![0];
  const final = {
    ...base,
    home: {
      ...base.home,
      pitchingAppearances: [
        line,
        { ...line, playerId: 'relief', started: false },
        { ...line, playerId: 'unused', started: false },
      ],
    },
  };
  tracker.record({ ...event('single'), pitcherId: starter }, position, position);
  tracker.record({ ...event('single'), pitcherId: 'relief' }, position, position);
  expect(tracker.finish(final).home.pitching).toEqual({
    [starter]: { gf: 0 },
    relief: { gf: 1 },
    unused: { gf: 0 },
  });
});

it('counts the runners left after a third-out force and excludes a runner-only third out', () => {
  const tracker = createSituationalTracker();
  const thirdOut = {
    ...event('groundout', [{ playerId: batter, from: 0, to: 1, result: 'out' }]),
    play: { ...event('groundout').play!, outsRecorded: 1 },
  } as GameEvent;
  tracker.record(
    thirdOut,
    { ...position, outs: 2 },
    { ...position, batting: 'home', bases: [null, null, null] },
  );
  tracker.record({ ...event('strikeout'), play: undefined } as GameEvent, position, position);
  expect(tracker.finish(result()).away.batting[batter]).toEqual({
    lob: 3,
    rispHits: 0,
    rispAb: 1,
    ph: 0,
  });
});
