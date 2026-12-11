import { describe, expect, it } from 'vitest';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import type { BattedBall, PlateAppearanceEvent, PlayAction } from '#models/game-result';
import { advancedFielding } from '#simulation/decisions/defense/fielding';
import { playGame } from '#simulation/game';
import { createScorecard } from '#simulation/scoring/score-game';
import { orderedPlay, resolveAdvancedPlay } from './advanced-plays.ts';
import { runnerMoves } from './play-resolution.ts';
import { resolveV3Play } from '#simulation/decisions/pitch-contact/contact-v3';
import { applyPlay, openingState } from './game-flow.ts';
import type { Bases } from './play-resolution.ts';

const loaded = ['first', 'second', 'third'] as const;
const fairGrounder: BattedBall = {
  x: -0.2,
  y: 0.35,
  launchAngle: -10,
  kind: 'groundBall',
  fielder: 'SS',
};

describe('v2 baserunning and credit', () => {
  it.each([
    [['first', null, null], [null, 'first', null], []],
    [['first', null, 'third'], [null, 'first', 'third'], []],
    [['first', 'second', null], [null, 'first', 'second'], []],
    [['first', 'second', 'third'], [null, 'first', 'second'], ['third']],
  ] as const)(
    'advances the forced chain on a groundout with bases %j',
    (bases, expectedBases, runs) => {
      const context = { batterId: 'batter', bases, outs: 0 };
      const play = resolveAdvancedPlay('groundout', context, { ground: 'batterAtFirst' }, true);
      expect(play).toMatchObject({
        bases: expectedBases,
        outsRecorded: 1,
        scoredPlayerIds: runs,
        retirements: [{ playerId: 'batter', base: 1 }],
      });
      expect(runnerMoves(bases, 'batter', play)).toContainEqual({
        playerId: 'first',
        from: 1,
        to: 2,
        result: 'safe',
      });
    },
  );

  it('keeps the previous outcome for old tuning and on the third out', () => {
    const bases = ['first', 'second', 'third'] as const;
    for (const [outs, enabled] of [
      [0, false],
      [2, true],
    ] as const) {
      const play = resolveAdvancedPlay(
        'groundout',
        { batterId: 'batter', bases, outs },
        { ground: 'batterAtFirst' },
        enabled,
      );
      expect(play).toMatchObject({ bases, scoredPlayerIds: [], outsRecorded: 1 });
      expect(runnerMoves(bases, 'batter', play)).toEqual([
        { playerId: 'batter', from: 0, to: 1, result: 'out' },
      ]);
    }
  });

  it('leaves unforced runners alone and preserves an out at second', () => {
    const unforced = { batterId: 'batter', bases: [null, 'second', 'third'] as const, outs: 1 };
    expect(
      resolveAdvancedPlay('groundout', unforced, { ground: 'batterAtFirst' }, true).bases,
    ).toEqual(unforced.bases);
    const forced = { ...unforced, bases: ['first', null, 'third'] as const };
    expect(
      resolveAdvancedPlay('groundout', forced, { ground: 'forceAtSecond' }, true),
    ).toMatchObject({
      outcome: 'fieldersChoice',
      bases: ['batter', null, 'third'],
      retirements: [{ playerId: 'first', base: 2 }],
    });
  });

  it('uses the same forced advancement for clean-play reconstruction after an error', () => {
    const context = { batterId: 'batter', bases: ['first', null, null] as const, outs: 0 };
    const decision = {
      outcome: 'reachedOnError' as const,
      contact: {
        ...fairGrounder,
        fielding: {
          fielder: 'SS' as const,
          reactionMs: 100,
          arrivalMs: 500,
          ballArrivalMs: 500,
          ordinaryOut: 'groundout' as const,
        },
      },
    };
    expect(resolveV3Play(decision, context, true, true).bases).toEqual([null, 'first', null]);
    expect(resolveV3Play(decision, context, true).bases).toEqual(context.bases);
  });

  it('records the batter out at first and credits the forced run', () => {
    const [batter, first, second, third] = exhibitionFixture.away.lineup;
    const bases: Bases = [first.id, second.id, third.id];
    const play = resolveAdvancedPlay(
      'groundout',
      { batterId: batter.id, bases, outs: 1 },
      { ground: 'batterAtFirst' },
      true,
    );
    const fielding = advancedFielding(fairGrounder, play, batter.id);
    expect(fielding.defense.at(-1)).toMatchObject({
      fielder: '1B',
      at: { kind: 'base', base: 1 },
      retires: batter.id,
    });
    const scorecard = createScorecard(exhibitionFixture);
    scorecard.record({
      ...play,
      batterId: batter.id,
      batting: 'away',
      inning: 1,
      pitches: [],
      contact: fairGrounder,
      runners: runnerMoves(bases, batter.id, play),
      ...fielding,
    });
    const score = scorecard.boxScore();
    expect(score.away.runs).toBe(1);
    expect(score.away.batting[0]).toMatchObject({ atBats: 1, runsBattedIn: 1 });
    expect(score.home.pitching.outs).toBe(1);
  });

  it('does not change other plays when forced advancement is enabled', () => {
    const context = { batterId: 'batter', bases: loaded, outs: 0 };
    for (const ground of ['forceAtSecond', 'doublePlay', 'triplePlay', 'advance'] as const) {
      expect(resolveAdvancedPlay('groundout', context, { ground }, true)).toEqual(
        resolveAdvancedPlay('groundout', context, { ground }),
      );
    }
    expect(resolveAdvancedPlay('single', context, {}, true)).toEqual(
      resolveAdvancedPlay('single', context, {}),
    );
  });

  it.each([['first', 'second', null], loaded] as const)(
    'resolves three ordered forces with no run for %j',
    (...bases) => {
      const play = resolveAdvancedPlay(
        'groundout',
        { batterId: 'batter', bases, outs: 0 },
        { ground: 'triplePlay' },
      );
      expect(play).toMatchObject({
        outcome: 'triplePlay',
        bases: [null, null, bases[2]],
        outsRecorded: 3,
        scoredPlayerIds: [],
        actions: [
          { type: 'out', playerId: 'second', kind: 'force', base: 3 },
          { type: 'out', playerId: 'first', kind: 'force', base: 2 },
          { type: 'out', playerId: 'batter', kind: 'batterBeforeFirst', base: 1 },
        ],
      });
      expect(
        advancedFielding(fairGrounder, play, 'batter')
          .defense.map(({ retires }) => retires)
          .filter(Boolean),
      ).toEqual(['second', 'first', 'batter']);
    },
  );

  it('retires forced lead runners at third and home while advancing the following runners', () => {
    const forceThird = resolveAdvancedPlay(
      'groundout',
      { batterId: 'batter', bases: ['first', 'second', null], outs: 0 },
      { ground: 'forceAtThird' },
    );
    expect(forceThird).toMatchObject({
      outcome: 'fieldersChoice',
      bases: ['batter', 'first', null],
      scoredPlayerIds: [],
      actions: [{ type: 'out', playerId: 'second', kind: 'force', base: 3 }],
    });

    const forceHome = resolveAdvancedPlay(
      'groundout',
      { batterId: 'batter', bases: loaded, outs: 2 },
      { ground: 'forceAtHome' },
    );
    expect(forceHome).toMatchObject({
      outcome: 'fieldersChoice',
      bases: ['batter', 'first', 'second'],
      scoredPlayerIds: [],
      actions: [{ type: 'out', playerId: 'third', kind: 'force', base: 4 }],
    });
    expect(advancedFielding(fairGrounder, forceHome, 'batter').defense.at(-1)).toMatchObject({
      fielder: 'C',
      retires: 'third',
    });
  });

  it('keeps both halves of a double play ordered and erases a run on a third out before first', () => {
    const ground = { ground: 'doublePlay' } as const;
    const start = { batterId: 'batter', bases: loaded, outs: 0 };
    const twoOuts = resolveAdvancedPlay('groundout', start, ground);
    expect(twoOuts).toMatchObject({
      outcome: 'doublePlay',
      outsRecorded: 2,
      scoredPlayerIds: ['third'],
      retirements: [
        { playerId: 'first', base: 2 },
        { playerId: 'batter', base: 1 },
      ],
    });
    expect(advancedFielding(fairGrounder, twoOuts, 'batter')).toMatchObject({
      defense: [
        { fielder: 'SS' },
        { fielder: '2B', retires: 'first' },
        { fielder: '1B', retires: 'batter' },
      ],
      coverage: [{ fielder: 'RF' }],
    });

    const thirdOut = resolveAdvancedPlay('groundout', { ...start, outs: 1 }, ground);
    expect(thirdOut).toMatchObject({
      outsRecorded: 2,
      scoredPlayerIds: [],
      actions: [
        { type: 'out', playerId: 'first', kind: 'force' },
        { type: 'out', playerId: 'batter', kind: 'batterBeforeFirst' },
      ],
    });
  });

  it('awards a run on an advancing grounder but omits RBI on a ground-ball double play', () => {
    const bases: Bases = [null, null, 'third'];
    const safeRun = resolveAdvancedPlay(
      'groundout',
      { batterId: 'batter', bases, outs: 0 },
      { ground: 'advance' },
    );
    expect(safeRun).toMatchObject({
      outsRecorded: 1,
      scoredPlayerIds: ['third'],
      bases: [null, null, null],
    });

    const [batter, first, second, third] = exhibitionFixture.away.lineup;
    const doublePlay = resolveAdvancedPlay(
      'groundout',
      { batterId: batter.id, bases: [first.id, second.id, third.id], outs: 0 },
      { ground: 'doublePlay' },
    );
    const play: PlateAppearanceEvent = {
      ...doublePlay,
      batterId: batter.id,
      batting: 'away',
      inning: 1,
      pitches: [],
      contact: fairGrounder,
      runners: [],
      defense: [],
    };
    const scorecard = createScorecard(exhibitionFixture);
    scorecard.record(play);
    const { away, home } = scorecard.boxScore();
    expect(away.runs).toBe(1);
    expect(away.batting[0]).toMatchObject({ playerId: batter.id, atBats: 1, runsBattedIn: 0 });
    expect(home.pitching.outs).toBe(2);
    expect(home.details?.pitching.groundOuts).toBe(1);
  });

  it('counts only runs crossing before a timed third out and none on a third-out force', () => {
    const run: PlayAction = { type: 'run', playerId: 'third' };
    const out = { type: 'out', playerId: 'first', base: 3 } as const;
    const after: PlayAction = { type: 'run', playerId: 'second' };
    expect(
      orderedPlay('single', loaded, [run, { ...out, kind: 'tag' }, after], 2).scoredPlayerIds,
    ).toEqual(['third']);
    expect(
      orderedPlay('fieldersChoice', loaded, [run, { ...out, kind: 'force' }, after], 2)
        .scoredPlayerIds,
    ).toEqual([]);
  });

  it('uses the cutoff on a hold and preserves the hit when a runner is tagged trying for an extra base', () => {
    const contact: BattedBall = { x: 0.28, y: 0.67, launchAngle: 16, kind: 'lineDrive' };
    const context = { batterId: 'batter', bases: ['first', null, null] as const, outs: 2 };
    const hold = resolveAdvancedPlay('single', context, { fromFirst: 'hold' });
    expect(hold).toMatchObject({
      bases: ['batter', 'first', null],
      outsRecorded: 0,
      heldRunnerIds: ['first'],
    });
    expect(advancedFielding(contact, hold, 'batter')).toMatchObject({
      defense: [{ fielder: 'RF' }, { fielder: '2B', at: { kind: 'point' } }],
      coverage: [
        { fielder: '3B', at: { kind: 'base', base: 3 } },
        { fielder: 'P', at: { kind: 'point' } },
      ],
    });

    const assist = resolveAdvancedPlay('single', context, { fromFirst: 'out' });
    expect(assist).toMatchObject({
      outcome: 'single',
      outsRecorded: 1,
      actions: [{ type: 'out', playerId: 'first', base: 3, kind: 'tag' }],
    });
    expect(advancedFielding(contact, assist, 'batter').defense.at(-1)).toMatchObject({
      fielder: '3B',
      retires: 'first',
      at: { kind: 'base', base: 3 },
    });
  });

  it('ends a walk-off at the winning run before a later tag and recredits the hit', () => {
    const batter = exhibitionFixture.home.lineup[0].id;
    const state = { ...openingState, inning: 9, batting: 'home' as const, outs: 2, bases: loaded };
    const play = resolveAdvancedPlay(
      'double',
      { batterId: batter, bases: loaded, outs: 2 },
      { fromFirst: 'out' },
    );
    const { credited, state: final } = applyPlay(state, play, exhibitionFixture);
    expect(credited).toMatchObject({
      outcome: 'single',
      scoredPlayerIds: ['third'],
      retirements: [],
      outsRecorded: 0,
    });
    expect(final).toMatchObject({ final: true, outs: 2, runs: { home: 1, away: 0 } });
  });

  it('keeps ordered outcomes and pitching totals consistent across multiple full games', () => {
    for (const seed of [1, 4, 5, 10, 2000, 2025]) {
      const fixture = { ...exhibitionFixture, seed };
      const frames = [...playGame(fixture, exhibitionPitching, standardV2, 2)];
      for (const { event, position, boxScore } of frames) {
        const play = event.play;
        if (!play?.actions) continue;
        expect(
          play.actions.filter(({ type }) => type === 'run').map(({ playerId }) => playerId),
        ).toEqual(play.scoredPlayerIds);
        expect(play.actions.filter(({ type }) => type === 'out')).toHaveLength(play.outsRecorded);
        expect(boxScore[play.batting].runs).toBe(position.runs[play.batting]);
      }
      const result = frames.at(-1)?.result;
      expect(result).toBeDefined();
      expect(result?.away.runs).not.toBe(result?.home.runs);
    }
  });
});
