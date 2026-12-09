import { describe, expect, it, vi } from 'vitest';
import type { BattedBall } from '#models/game-result';
import { resolveAdvancedPlay } from '#simulation/rules/advanced-plays';
import { resolvePlay, runnerMoves } from '#simulation/rules/play-resolution';
import { advancedFielding, chooseGroundBallPlan, defensiveTouches } from './fielding.ts';

const grounder: BattedBall = {
  x: -0.2,
  y: 0.36,
  launchAngle: -10,
  kind: 'groundBall',
  fielder: 'SS',
};

describe('playing and scoring defensive outs', () => {
  it('records the pickup, receiving fielder, and runner retired on a routine groundout', () => {
    const play = resolvePlay('groundout', { batterId: 'batter', bases: [null, null, null] });
    expect(defensiveTouches(grounder, play, 'batter')).toEqual([
      { fielder: 'SS', at: { kind: 'contact' } },
      { fielder: '1B', at: { kind: 'base', base: 1 }, retires: 'batter' },
    ]);
    expect(
      defensiveTouches({ ...grounder, x: 0.25, y: 0.24, fielder: '1B' }, play, 'batter').map(
        ({ fielder }) => fielder,
      ),
    ).toEqual(['1B', '1B']);
    expect(
      defensiveTouches({ ...grounder, x: 0.4, y: 0.4, fielder: '1B' }, play, 'batter').map(
        ({ fielder }) => fielder,
      ),
    ).toEqual(['1B', 'P']);
  });

  it('puts the batter on first and retires the prior runner on a force at second', () => {
    const bases = ['lead', null, 'third'] as const;
    const plan = chooseGroundBallPlan('groundout', bases, { forceSecondRate: 1 }, () => 0.5);
    const play = resolvePlay('groundout', { batterId: 'batter', bases }, plan);
    expect(play).toMatchObject({
      outcome: 'fieldersChoice',
      bases: ['batter', null, 'third'],
      outsRecorded: 1,
      scoredPlayerIds: [],
    });
    expect(defensiveTouches(grounder, play, 'batter').at(-1)).toEqual({
      fielder: '2B',
      at: { kind: 'base', base: 2 },
      retires: 'lead',
    });
    expect(runnerMoves(bases, 'batter', play)).toEqual([
      { playerId: 'batter', from: 0, to: 1, result: 'safe' },
      { playerId: 'lead', from: 1, to: 2, result: 'out' },
    ]);
  });

  it('returns a single from the outfield without recording an assist or extra base', () => {
    const bases = ['lead', null, null] as const;
    const play = resolvePlay('single', { batterId: 'batter', bases });
    const hit: BattedBall = { x: 0.2, y: 0.65, launchAngle: 9, kind: 'groundBall' };
    expect(defensiveTouches(hit, play, 'batter')).toEqual([
      { fielder: 'RF', at: { kind: 'contact' } },
      { fielder: '2B', at: { kind: 'base', base: 2 } },
    ]);
    expect(runnerMoves(bases, 'batter', play)).toEqual([
      { playerId: 'batter', from: 0, to: 1, result: 'safe' },
      { playerId: 'lead', from: 1, to: 2, result: 'safe' },
    ]);
  });

  it('draws for the force at second only when the current play can attempt it', () => {
    const random = vi.fn(() => 0.5);
    const tuning = { forceSecondRate: 0.25 };
    expect(chooseGroundBallPlan('single', ['lead', null, null], tuning, random)).toBe(
      'batterAtFirst',
    );
    expect(chooseGroundBallPlan('groundout', ['trail', 'lead', null], tuning, random)).toBe(
      'batterAtFirst',
    );
    expect(random).not.toHaveBeenCalled();
    expect(chooseGroundBallPlan('groundout', ['lead', null, null], tuning, random)).toBe(
      'batterAtFirst',
    );
    expect(random).toHaveBeenCalledTimes(1);
  });
});

describe('coordinated defensive coverage', () => {
  const carryDistance = 0.16;
  const atFirst = { kind: 'base', base: 1 };
  const atSecond = { kind: 'base', base: 2 };
  const atHome = { kind: 'base', base: 4 };
  const context = { batterId: 'batter', bases: ['first', null, null] as const, outs: 0 };
  const twoOuts = resolveAdvancedPlay('groundout', context, { ground: 'doublePlay' });

  it.each([
    ['SS', '2B'],
    ['2B', 'SS'],
  ] as const)(
    'has the %s feed the %s at second and the first baseman finish the double play',
    (fielder, pivot) => {
      const { defense, coverage } = advancedFielding(
        { ...grounder, fielder },
        twoOuts,
        'batter',
        carryDistance,
      );
      expect(defense).toEqual([
        { fielder, at: { kind: 'contact' } },
        { fielder: pivot, at: atSecond, retires: 'first' },
        { fielder: '1B', at: atFirst, retires: 'batter' },
      ]);
      expect(coverage).toMatchObject([
        { fielder: 'CF', at: { kind: 'point' } },
        { fielder: 'RF', at: { kind: 'point' } },
      ]);
    },
  );

  it('uses the pitcher at first when the first baseman is drawn away, including after a feed at second', () => {
    const wide: BattedBall = { ...grounder, x: 0.36, y: 0.37, fielder: '1B' };
    const close: BattedBall = { ...wide, x: 0.26, y: 0.27 };
    const between: BattedBall = { ...wide, x: 0.32, y: 0.29 };
    const groundout = resolveAdvancedPlay('groundout', context, { ground: 'batterAtFirst' });
    expect(
      advancedFielding(wide, groundout, 'batter', carryDistance).defense.map(
        ({ fielder }) => fielder,
      ),
    ).toEqual(['1B', 'P']);
    expect(
      advancedFielding(close, groundout, 'batter', carryDistance).defense.map(
        ({ fielder }) => fielder,
      ),
    ).toEqual(['1B', '1B']);
    expect(
      advancedFielding(wide, twoOuts, 'batter', carryDistance).defense.map(
        ({ fielder }) => fielder,
      ),
    ).toEqual(['1B', 'SS', 'P']);
    expect(
      advancedFielding(close, twoOuts, 'batter', carryDistance).defense.map(
        ({ fielder }) => fielder,
      ),
    ).toEqual(['1B', 'SS', '1B']);
    expect(
      advancedFielding(between, groundout, 'batter', carryDistance).defense.map(
        ({ fielder }) => fielder,
      ),
    ).toEqual(['1B', '1B']);
    expect(
      advancedFielding(between, twoOuts, 'batter', carryDistance).defense.map(
        ({ fielder }) => fielder,
      ),
    ).toEqual(['1B', 'SS', 'P']);
  });

  it('lets the catcher receive a routine throw home and the pitcher cover when the catcher fields away from the plate', () => {
    const force = resolveAdvancedPlay(
      'groundout',
      { ...context, bases: ['first', 'second', 'third'] },
      { ground: 'forceAtHome' },
    );
    const fromShort = advancedFielding(grounder, force, 'batter', carryDistance);
    expect(fromShort.defense.at(-1)).toEqual({ fielder: 'C', at: atHome, retires: 'third' });
    expect(fromShort.coverage).toMatchObject([{ fielder: 'P', at: { kind: 'point' } }]);
    const fromCatcher = advancedFielding(
      { ...grounder, x: 0.035, y: 0.15, fielder: 'C' },
      force,
      'batter',
      carryDistance,
    );
    expect(fromCatcher.defense.at(-1)).toEqual({ fielder: 'P', at: atHome, retires: 'third' });
    expect(fromCatcher.coverage).toBeUndefined();
  });

  it('keeps a cutoff touch, a middle infielder covering second, and the outfield backup distinct', () => {
    const contact: BattedBall = { x: 0.28, y: 0.67, launchAngle: 16, kind: 'lineDrive' };
    const single = resolveAdvancedPlay('single', { ...context, bases: [null, null, null] }, {});
    const { defense, coverage } = advancedFielding(contact, single, 'batter', carryDistance);
    expect(defense).toMatchObject([
      { fielder: 'RF', at: { kind: 'contact' } },
      { fielder: '2B', at: { kind: 'point' } },
    ]);
    expect(coverage).toMatchObject([
      { fielder: 'SS', at: atSecond },
      { fielder: 'CF', at: { kind: 'point' } },
    ]);
  });
});
