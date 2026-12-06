import { describe, expect, it, vi } from 'vitest';
import type { BattedBall } from '#models/game-result';
import { resolvePlay, runnerMoves } from '#simulation/rules/play-resolution';
import { chooseGroundBallPlan, defensiveTouches } from './fielding.ts';

const grounder: BattedBall = { x: -0.2, y: 0.36, launchAngle: -10, kind: 'groundBall', fielder: 'SS' };

describe('playing and scoring defensive outs', () => {
  it('records the pickup, receiving fielder, and runner retired on a routine groundout', () => {
    const play = resolvePlay('groundout', { batterId: 'batter', bases: [null, null, null] });
    expect(defensiveTouches(grounder, play, 'batter')).toEqual([
      { fielder: 'SS', at: { kind: 'contact' } },
      { fielder: '1B', at: { kind: 'base', base: 1 }, retires: 'batter' },
    ]);
    expect(defensiveTouches({ ...grounder, x: 0.25, y: 0.24, fielder: '1B' }, play, 'batter').map(({ fielder }) => fielder)).toEqual(['1B', '1B']);
    expect(defensiveTouches({ ...grounder, x: 0.4, y: 0.4, fielder: '1B' }, play, 'batter').map(({ fielder }) => fielder)).toEqual(['1B', 'P']);
  });

  it('puts the batter on first and retires the prior runner on a force at second', () => {
    const bases = ['lead', null, 'third'] as const;
    const plan = chooseGroundBallPlan('groundout', bases, { forceSecondRate: 1 }, () => 0.5);
    const play = resolvePlay('groundout', { batterId: 'batter', bases }, plan);
    expect(play).toMatchObject({ outcome: 'fieldersChoice', bases: ['batter', null, 'third'], outsRecorded: 1, scoredPlayerIds: [] });
    expect(defensiveTouches(grounder, play, 'batter').at(-1)).toEqual({ fielder: '2B', at: { kind: 'base', base: 2 }, retires: 'lead' });
    expect(runnerMoves(bases, 'batter', play)).toEqual([
      { playerId: 'batter', from: 0, to: 1, result: 'safe' }, { playerId: 'lead', from: 1, to: 2, result: 'out' },
    ]);
  });

  it('returns a single from the outfield without recording an assist or extra base', () => {
    const bases = ['lead', null, null] as const;
    const play = resolvePlay('single', { batterId: 'batter', bases });
    const hit: BattedBall = { x: 0.2, y: 0.65, launchAngle: 9, kind: 'groundBall' };
    expect(defensiveTouches(hit, play, 'batter')).toEqual([
      { fielder: 'RF', at: { kind: 'contact' } }, { fielder: '2B', at: { kind: 'base', base: 2 } },
    ]);
    expect(runnerMoves(bases, 'batter', play)).toEqual([
      { playerId: 'batter', from: 0, to: 1, result: 'safe' }, { playerId: 'lead', from: 1, to: 2, result: 'safe' },
    ]);
  });

  it('draws for the force at second only when the current play can attempt it', () => {
    const random = vi.fn(() => 0.5);
    const tuning = { forceSecondRate: 0.25 };
    expect(chooseGroundBallPlan('single', ['lead', null, null], tuning, random)).toBe('batterAtFirst');
    expect(chooseGroundBallPlan('groundout', ['trail', 'lead', null], tuning, random)).toBe('batterAtFirst');
    expect(random).not.toHaveBeenCalled();
    expect(chooseGroundBallPlan('groundout', ['lead', null, null], tuning, random)).toBe('batterAtFirst');
    expect(random).toHaveBeenCalledTimes(1);
  });
});
