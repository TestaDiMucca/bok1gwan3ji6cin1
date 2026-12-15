import { describe, expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type {
  GamePitchEvent,
  GamePosition,
  GameResult,
  PlateAppearanceEvent,
  PlayOutcome,
} from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import { createNotablePlayTracker } from './notable-plays.ts';

const position: GamePosition = {
  inning: 1,
  batting: 'away',
  batterId: 'batter',
  outs: 0,
  count: { balls: 0, strikes: 0 },
  bases: [null, null, null],
  runs: { away: 0, home: 0 },
};
const pitch = {
  kind: 'fastball',
  velocity: 90,
  x: 0,
  y: 2,
  outcome: 'inPlay',
  countBefore: { balls: 0, strikes: 0 },
} as const;

function event(
  sequence: number,
  outcome: PlayOutcome,
  options: Partial<PlateAppearanceEvent> = {},
): GamePitchEvent {
  return {
    sequence,
    inning: 1,
    batting: 'away',
    batterId: 'batter',
    pitch,
    fielders: { SS: 'shortstop', '2B': 'second', '1B': 'first' },
    play: {
      inning: 1,
      batting: 'away',
      batterId: 'batter',
      outcome,
      outsRecorded: 1,
      scoredPlayerIds: [],
      pitches: [pitch],
      runners: [],
      defense: [],
      ...options,
    },
  };
}

function finalGame(outs = 27, pitcherCount = 1, opposingOuts = 0): GameResult {
  const box = createScorecard(exhibitionFixture, 3).boxScore();
  const first = box.home.pitchingAppearances![0];
  const appearances =
    pitcherCount === 1
      ? [{ ...first, outs }]
      : [
          { ...first, outs: 18 },
          { ...first, playerId: 'reliever', started: false, outs: outs - 18 },
        ];
  return {
    ...box,
    away: {
      ...box.away,
      hits: 0,
      runs: 0,
      pitching: { ...box.away.pitching, outs: opposingOuts },
    },
    home: {
      ...box.home,
      runs: 1,
      pitching: { ...box.home.pitching, outs },
      pitchingAppearances: appearances,
    },
    plays: [],
  };
}

describe('notable play tracking', () => {
  it('records a cycle at its completing hit and credits the first fielder in each multi-out play', () => {
    const tracker = createNotablePlayTracker(exhibitionFixture);
    for (const [index, hit] of (
      ['single', 'double', 'triple', 'homeRun', 'single'] as const
    ).entries())
      tracker.record(event(index + 1, hit), position);
    const touches = [
      { fielder: 'SS' as const, at: { kind: 'contact' as const } },
      {
        fielder: '2B' as const,
        at: { kind: 'base' as const, base: 2 as const },
        retires: 'runner',
      },
      {
        fielder: '1B' as const,
        at: { kind: 'base' as const, base: 1 as const },
        retires: 'batter',
      },
    ];
    tracker.record(event(6, 'doublePlay', { outsRecorded: 2, defense: touches }), position);
    tracker.record(event(7, 'doublePlay', { outsRecorded: 3, defense: touches }), position);
    tracker.record(
      { ...event(8, 'doublePlay', { outsRecorded: 2, defense: touches }), fielders: undefined },
      position,
    );
    const result = tracker.finish(finalGame(), position);
    expect(result.fieldersComplete).toBe(false);
    expect(result.plays.filter(({ kind }) => kind === 'cycle')).toMatchObject([
      { sequence: 4, side: 'away', playerId: 'batter' },
    ]);
    expect(result.plays.filter(({ kind }) => kind === 'doublePlay')).toMatchObject([
      { sequence: 6, side: 'home', playerId: 'shortstop' },
      { sequence: 8, side: 'home', teamId: exhibitionFixture.home.id },
    ]);
    expect(result.plays.find(({ sequence }) => sequence === 8)?.playerId).toBeUndefined();
    expect(result.plays.find(({ kind }) => kind === 'triplePlay')).toMatchObject({
      sequence: 7,
      playerId: 'shortstop',
    });
  });

  it('credits one pitcher for a complete-game shutout, no-hitter and perfect game', () => {
    const tracker = createNotablePlayTracker(exhibitionFixture);
    tracker.record(event(1, 'strikeout'), position);
    expect(tracker.finish(finalGame(), position).plays).toMatchObject([
      { kind: 'shutout', playerId: exhibitionFixture.home.startingPitcher.id },
      { kind: 'noHitter', playerId: exhibitionFixture.home.startingPitcher.id },
      { kind: 'perfectGame', playerId: exhibitionFixture.home.startingPitcher.id },
    ]);
  });

  it('uses the frozen regulation length for no-hitter and perfect-game outs', () => {
    const sevenInnings = {
      ...exhibitionFixture,
      rules: { ...exhibitionFixture.rules, regulationInnings: 7 },
    };
    const tracker = createNotablePlayTracker(sevenInnings);
    tracker.record(event(1, 'strikeout'), position);
    const plays = tracker.finish(finalGame(21, 1, 18), { ...position, inning: 7 }).plays;
    expect(plays.map(({ kind }) => kind)).toContain('noHitter');
    expect(plays.map(({ kind }) => kind)).toContain('perfectGame');
    expect(plays.filter(({ kind }) => kind === 'noHitter')).toMatchObject([{ side: 'home' }]);

    const shortTracker = createNotablePlayTracker(sevenInnings);
    shortTracker.record(event(1, 'strikeout'), position);
    expect(
      shortTracker.finish(finalGame(18), { ...position, inning: 7 }).plays.map(({ kind }) => kind),
    ).not.toContain('noHitter');
  });

  it('keeps a perfect-game bid intact after a caught foul', () => {
    const tracker = createNotablePlayTracker(exhibitionFixture);
    tracker.record(event(1, 'foulOut'), position);
    expect(tracker.finish(finalGame(), position).plays.map(({ kind }) => kind)).toContain(
      'perfectGame',
    );
  });

  it('records an individual no-hitter in a loss but not a perfect game', () => {
    const tracker = createNotablePlayTracker(exhibitionFixture);
    tracker.record(event(1, 'strikeout'), position);
    const result = finalGame();
    const lostNoHitter = {
      ...result,
      away: { ...result.away, runs: 1, hits: 0 },
      home: { ...result.home, runs: 0 },
    };
    expect(
      tracker
        .finish(lostNoHitter, position)
        .plays.filter(({ side }) => side === 'home')
        .map(({ kind, playerId }) => ({ kind, playerId })),
    ).toEqual([{ kind: 'noHitter', playerId: exhibitionFixture.home.startingPitcher.id }]);
  });

  it('keeps combined pitching as one team achievement and requires 27 defensive outs for a no-hitter', () => {
    const tracker = createNotablePlayTracker(exhibitionFixture);
    tracker.record(event(1, 'strikeout'), position);
    const combined = tracker.finish(finalGame(27, 2), position).plays;
    expect(combined.map(({ kind }) => kind)).toEqual(['shutout', 'noHitter', 'perfectGame']);
    expect(
      combined.every(({ playerId, pitcherIds }) => !playerId && pitcherIds?.length === 2),
    ).toBe(true);
    expect(tracker.finish(finalGame(24), position).plays.map(({ kind }) => kind)).toEqual([
      'shutout',
    ]);
  });

  it.each(['walk', 'hitByPitch', 'reachedOnError', 'fieldersChoice'] as const)(
    'rejects a perfect game after %s even when no hit or run scores',
    (outcome) => {
      const tracker = createNotablePlayTracker(exhibitionFixture);
      tracker.record(event(1, outcome), position);
      expect(tracker.finish(finalGame(), position).plays.map(({ kind }) => kind)).toEqual([
        'shutout',
        'noHitter',
      ]);
    },
  );

  it('rejects a perfect game for an actually played automatic-runner half or a runner play', () => {
    const tracker = createNotablePlayTracker(exhibitionFixture);
    tracker.record(event(1, 'strikeout'), {
      ...position,
      inning: 10,
      bases: [null, 'runner', null],
    });
    expect(
      tracker.finish(finalGame(30), { ...position, inning: 10 }).plays.map(({ kind }) => kind),
    ).toEqual(['shutout', 'noHitter']);
    const runner = createNotablePlayTracker(exhibitionFixture);
    runner.record(
      {
        ...event(1, 'strikeout'),
        play: undefined,
        runnerPlay: {
          inning: 1,
          batting: 'away',
          runnerId: 'r',
          from: 1,
          to: 2,
          outcome: 'caughtStealing',
          thrown: true,
          defense: [],
          afterPlateAppearances: 0,
        },
      },
      position,
    );
    expect(runner.finish(finalGame(), position).plays.map(({ kind }) => kind)).not.toContain(
      'perfectGame',
    );
  });

  it('discards all achievements for forfeits and never credits an unknown pitcher', () => {
    const tracker = createNotablePlayTracker(exhibitionFixture);
    tracker.record(event(1, 'doublePlay', { outsRecorded: 2 }), position);
    const result = finalGame();
    expect(
      tracker.finish(
        {
          ...result,
          forfeit: { losingSide: 'away', inning: 1, stage: 'inGame', countsStats: true },
        },
        position,
      ),
    ).toMatchObject({ status: 'forfeit', plays: [] });
    expect(
      tracker
        .finish({ ...result, home: { ...result.home, pitchingAppearances: undefined } }, position)
        .plays.filter(
          ({ kind }) => kind === 'shutout' || kind === 'noHitter' || kind === 'perfectGame',
        )
        .every(({ playerId, pitcherIds }) => !playerId && !pitcherIds),
    ).toBe(true);
  });

  it('marks fielding attribution incomplete for partial alignments and multi-out plays without touches', () => {
    const partial = createNotablePlayTracker(exhibitionFixture);
    partial.record(
      {
        ...event(1, 'doublePlay', {
          outsRecorded: 2,
          defense: [{ fielder: 'SS', at: { kind: 'contact' } }],
        }),
        fielders: { '1B': 'first' },
      },
      position,
    );
    const result = partial.finish(finalGame(), position);
    expect(result.fieldersComplete).toBe(false);
    expect(result.plays.find(({ kind }) => kind === 'doublePlay')?.playerId).toBeUndefined();
    const empty = createNotablePlayTracker(exhibitionFixture);
    empty.record(
      {
        ...event(1, 'doublePlay', { outsRecorded: 2 }),
        fielders: {
          P: 'p',
          C: 'c',
          '1B': '1',
          '2B': '2',
          '3B': '3',
          SS: 's',
          LF: 'l',
          CF: 'm',
          RF: 'r',
        },
      },
      position,
    );
    expect(empty.finish(finalGame(), position).fieldersComplete).toBe(false);
  });
});
