import { describe, expect, it } from 'vitest';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { respondToPitch } from '#simulation/decisions/pitch-contact/batting/batting';
import {
  classifyContact,
  resolveContact,
} from '#simulation/decisions/pitch-contact/contact-geometry';
import { selectFairBall } from '#simulation/decisions/pitch-contact/fair-ball';
import { selectPitch } from '#simulation/decisions/pitch-contact/pitching';
import { advanceCount } from '#simulation/rules/count';
import { applyPlay, openingState, type GameState } from '#simulation/rules/game-flow';
import { isHit, resolvePlay } from '#simulation/rules/play-resolution';

describe('tunable pitch and batter decisions', () => {
  it('chooses only from the pitcher repertoire and can change location with the same draw', () => {
    const count = { balls: 0, strikes: 0 };
    const profile = {
      ...exhibitionTuning.pitching,
      mix: { fastball: 0, slider: 0, curveball: 1, changeup: 0 },
    };
    const strike = selectPitch(
      exhibitionPitching.home,
      count,
      { ...profile, zoneRate: 1 },
      () => 0.5,
    );
    const ball = selectPitch(
      exhibitionPitching.home,
      count,
      { ...profile, zoneRate: 0 },
      () => 0.5,
    );

    expect(strike).toEqual({ kind: 'curveball', velocity: 79, x: 0, y: 0 });
    expect(ball.kind).toBe('curveball');
    expect(Math.max(Math.abs(ball.x), Math.abs(ball.y))).toBeGreaterThan(1);
  });

  it('supports a batter tuning override on a fixed pitch and draw', () => {
    const pitch = { kind: 'fastball', velocity: 94, x: 0, y: 0 } as const;
    const count = { balls: 0, strikes: 0 };
    const profile = { ...exhibitionTuning.batter, zoneContactRate: 1, foulRate: 0 };
    expect(respondToPitch(pitch, count, { ...profile, zoneSwingRate: 0 }, () => 0.5)).toBe(
      'calledStrike',
    );
    expect(respondToPitch(pitch, count, { ...profile, zoneSwingRate: 1 }, () => 0.5)).toBe(
      'inPlay',
    );
    expect(
      selectFairBall(
        [
          ['groundout', 0],
          ['triple', 1],
        ],
        () => 0.5,
      ),
    ).toBe('triple');
  });

  it('uses the launch angle to separate contact types and assign a fielder to each batted-ball out', () => {
    const tuning = exhibitionTuning.contact;
    expect([9, 10, 25, 50, 51].map((angle) => classifyContact(angle, tuning))).toEqual([
      'groundBall',
      'lineDrive',
      'flyBall',
      'flyBall',
      'popup',
    ]);
    const fly = resolveContact('flyout', tuning, () => 0.5);
    const popup = resolveContact('flyout', tuning, () => 0.99);
    expect(fly).toMatchObject({ outcome: 'flyout', contact: { fielder: 'CF' } });
    expect(popup.outcome).toBe('popout');
    expect(popup.contact.fielder).toBeDefined();
    expect(Math.hypot(popup.contact.x, popup.contact.y)).toBeLessThan(
      Math.hypot(fly.contact.x, fly.contact.y),
    );
    expect(resolveContact('single', tuning, () => 0).contact.fielder).toBeUndefined();
  });

  it('shifts ground and air outs and hit power without changing how many fair balls are hits', () => {
    const draws = Array.from({ length: 1000 }, (_, index) => (index + 0.5) / 1000);
    const sample = (groundBall: number, power: number) =>
      draws.map((draw) =>
        selectFairBall(exhibitionTuning.fairBall, () => draw, { groundBall, power }),
      );
    const ground = sample(0.55, 0);
    const air = sample(-0.55, 0);
    const neutral = sample(0, 0);
    const power = sample(0, 0.55);

    expect(ground.filter((outcome) => outcome === 'groundout').length).toBeGreaterThan(
      air.filter((outcome) => outcome === 'groundout').length,
    );
    expect(power.filter((outcome) => outcome === 'homeRun').length).toBeGreaterThan(
      neutral.filter((outcome) => outcome === 'homeRun').length,
    );
    expect(ground.filter(isHit)).toHaveLength(neutral.filter(isHit).length);
    expect(power.filter(isHit)).toHaveLength(neutral.filter(isHit).length);
  });
});

describe('game rules', () => {
  it('keeps two strikes on a foul and ends the at-bat on strike three or ball four', () => {
    expect(advanceCount({ balls: 1, strikes: 2 }, 'foul')).toEqual({
      count: { balls: 1, strikes: 2 },
    });
    expect(advanceCount({ balls: 1, strikes: 2 }, 'swingingStrike')).toEqual({
      result: 'strikeout',
    });
    expect(advanceCount({ balls: 3, strikes: 2 }, 'ball')).toEqual({ result: 'walk' });
  });

  it('advances only forced runners on a walk', () => {
    const loaded = resolvePlay('walk', { batterId: 'batter', bases: ['first', 'second', 'third'] });
    expect(loaded).toEqual({
      outcome: 'walk',
      bases: ['batter', 'first', 'second'],
      outsRecorded: 0,
      scoredPlayerIds: ['third'],
    });
    const gap = resolvePlay('walk', { batterId: 'batter', bases: [null, 'second', 'third'] });
    expect(gap.bases).toEqual(['batter', 'second', 'third']);
    expect(gap.scoredPlayerIds).toEqual([]);
  });

  it('advances runners from lead base to trailing base on a hit', () => {
    const play = resolvePlay('double', { batterId: 'batter', bases: ['first', 'second', 'third'] });
    expect(play.bases).toEqual([null, 'batter', 'first']);
    expect(play.scoredPlayerIds).toEqual(['third', 'second']);
  });

  it('clears the bases and keeps each team’s place in the batting order after three outs', () => {
    const state: GameState = {
      ...openingState,
      outs: 2,
      bases: ['on', null, null],
      nextBatter: { away: 8, home: 3 },
    };
    const out = resolvePlay('groundout', { batterId: 'batter', bases: state.bases });
    const next = applyPlay(state, out, exhibitionFixture).state;
    expect(next).toMatchObject({
      batting: 'home',
      inning: 1,
      outs: 0,
      nextBatter: { away: 0, home: 3 },
    });
    expect(next.bases).toEqual([null, null, null]);
  });

  it('skips the bottom of the ninth when the home team is ahead', () => {
    const state: GameState = {
      ...openingState,
      inning: 9,
      outs: 2,
      runs: { away: 1, home: 2 },
      bases: ['stranded', null, null],
    };
    const next = applyPlay(
      state,
      resolvePlay('flyout', { batterId: 'batter', bases: state.bases }),
      exhibitionFixture,
    ).state;
    expect(next).toMatchObject({
      final: true,
      batting: 'away',
      inning: 9,
      outs: 3,
      bases: [null, null, null],
    });
  });

  it('credits only the winning run on a walk-off hit and all runs on a home run', () => {
    const state: GameState = {
      ...openingState,
      inning: 9,
      batting: 'home',
      bases: [null, 'second', 'third'],
    };
    const context = { batterId: 'batter', bases: state.bases };
    const hit = applyPlay(state, resolvePlay('double', context), exhibitionFixture);
    expect(hit.credited).toMatchObject({ outcome: 'single', scoredPlayerIds: ['third'] });
    expect(hit.state).toMatchObject({ final: true, runs: { away: 0, home: 1 } });

    const homer = applyPlay(state, resolvePlay('homeRun', context), exhibitionFixture);
    expect(homer.credited.scoredPlayerIds).toEqual(['third', 'second', 'batter']);
    expect(homer.state).toMatchObject({ final: true, runs: { away: 0, home: 3 } });
  });

  it('starts extras on a tie and ends them after the home team completes its chance to bat', () => {
    const state: GameState = { ...openingState, inning: 9, batting: 'home', outs: 2 };
    const out = resolvePlay('strikeout', { batterId: 'batter', bases: state.bases });
    const extra = applyPlay(state, out, exhibitionFixture).state;
    expect(extra).toMatchObject({ batting: 'away', inning: 10, outs: 0, final: false });
    expect(extra.bases).toEqual([null, null, null]);

    const trailingHome: GameState = {
      ...extra,
      batting: 'home',
      outs: 2,
      runs: { away: 1, home: 0 },
      bases: ['stranded', null, null],
    };
    const lastOut = resolvePlay('strikeout', { batterId: 'batter', bases: trailingHome.bases });
    expect(applyPlay(trailingHome, lastOut, exhibitionFixture).state).toMatchObject({
      final: true,
      outs: 3,
      bases: [null, null, null],
    });
  });

  it('replaces stranded runners with the incoming automatic runner only in extra innings', () => {
    const fixture = {
      ...exhibitionFixture,
      rules: { ...exhibitionFixture.rules, automaticRunner: true },
    };
    const bases = ['stranded', null, null] as const;
    const out = resolvePlay('strikeout', { batterId: 'batter', bases });
    const regulation = { ...openingState, inning: 9, outs: 2, bases };
    const nextHome = applyPlay(regulation, out, fixture).state;
    expect(nextHome.bases).toEqual([null, null, null]);
    const awayExtra = applyPlay({ ...nextHome, outs: 2, bases }, out, fixture).state;
    expect(awayExtra.bases).toEqual([null, fixture.away.lineup[0].id, null]);
    const homeExtra = applyPlay(
      { ...awayExtra, outs: 2, bases, nextBatter: { away: 1, home: 0 } },
      out,
      fixture,
    ).state;
    expect(homeExtra.bases).toEqual([null, fixture.home.lineup.at(-1)?.id, null]);
  });
});
