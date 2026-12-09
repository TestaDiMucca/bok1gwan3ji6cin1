import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import type { BatterProfile, PitcherProfile } from '#models/player-profile';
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
import { playGame, simulateGame } from './game.ts';

it.each([
  [1, 'cd897fe2d8aafd10a049f347384ac8adcd7eb08a5f272e3831ec7a67ea9d0057'],
  [2, '301a3ebead3e7be1ba0392a0c510626b5095d3a7f49400843d92e7a2559364ff'],
  [3, '50e53057bd208c6e6a03b78696c748edb8f3a958b99039c7da1aa3ccca3d48f8'],
  [4, '50e53057bd208c6e6a03b78696c748edb8f3a958b99039c7da1aa3ccca3d48f8'],
  [5, '011358ab336470ffa969980e4e3a7c15fb1de5ac79a1d6fc570bac01d69c57bb'],
] as const)('preserves all frozen engine %i game frames byte for byte', (engine, digest) => {
  const fixture = {
    ...exhibitionFixture,
    rules: { ...exhibitionFixture.rules, designatedHitter: engine >= 4 },
  };
  const frames = [
    ...playGame(fixture, exhibitionPitching, leagueTuningProfiles[`standard-v${engine}`], engine),
  ];
  expect(createHash('sha256').update(JSON.stringify(frames)).digest('hex')).toBe(digest);
});

it('coordinates double-play coverage in engine six without changing the pitches or game score', () => {
  const tuning = leagueTuningProfiles['standard-v5'];
  const legacy = [...playGame(exhibitionFixture, exhibitionPitching, tuning, 5)];
  const current = [...playGame(exhibitionFixture, exhibitionPitching, tuning, 6)];
  expect(
    current.map(({ event, position, boxScore }) => ({ pitch: event.pitch, position, boxScore })),
  ).toEqual(
    legacy.map(({ event, position, boxScore }) => ({ pitch: event.pitch, position, boxScore })),
  );
  const doublePlay = current.find(({ event }) => event.play?.outcome === 'doublePlay')?.event.play;
  expect(doublePlay).toMatchObject({
    defense: [
      { fielder: 'SS' },
      { fielder: '2B', at: { kind: 'base', base: 2 } },
      { fielder: '1B', at: { kind: 'base', base: 1 } },
    ],
    coverage: [
      { fielder: 'CF', at: { kind: 'point' } },
      { fielder: 'RF', at: { kind: 'point' } },
    ],
  });
});

it('records a tuned triple play through game flow, fielding, scoring, and replay', () => {
  const fixture = { ...exhibitionFixture, seed: 2 };
  const legacy = leagueTuningProfiles['standard-v5'];
  const tuning = { ...legacy, advanced: { ...legacy.advanced!, triplePlay: 1 } };
  const frames = [...playGame(fixture, exhibitionPitching, tuning, 7)];
  const index = frames.findIndex(({ event }) => event.play?.outcome === 'triplePlay');
  expect(index).toBeGreaterThan(0);
  const { event, boxScore } = frames[index];
  const defense = event.batting === 'home' ? 'away' : 'home';
  expect(event.play).toMatchObject({ outsRecorded: 3, scoredPlayerIds: [] });
  expect(event.play?.defense.filter(({ retires }) => retires)).toHaveLength(3);
  expect(boxScore[defense].pitching.outs - frames[index - 1].boxScore[defense].pitching.outs).toBe(
    3,
  );
  expect(
    boxScore[defense].fielding!.reduce((sum, line) => sum + line.putouts, 0) -
      frames[index - 1].boxScore[defense].fielding!.reduce((sum, line) => sum + line.putouts, 0),
  ).toBe(3);
  expect([...playGame(fixture, exhibitionPitching, tuning, 7)]).toEqual(frames);
  expect(
    [...playGame(fixture, exhibitionPitching, legacy, 7)].some(
      ({ event }) => event.play?.outcome === 'triplePlay',
    ),
  ).toBe(false);
});

it('keeps designated-hitter games identical between engine versions three and four', () => {
  const legacy = simulateGame(
    exhibitionFixture,
    exhibitionPitching,
    leagueTuningProfiles['standard-v3'],
    3,
  );
  const modern = simulateGame(
    exhibitionFixture,
    exhibitionPitching,
    leagueTuningProfiles['standard-v4'],
    4,
  );
  expect(JSON.stringify(modern)).toBe(JSON.stringify(legacy));
});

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

describe('complete seeded games', () => {
  const run = (seed: number) =>
    simulateGame({ ...exhibitionFixture, seed }, exhibitionPitching, exhibitionTuning);

  it('publishes live line and box scores without mutating earlier frames', () => {
    const frames = [...playGame(exhibitionFixture, exhibitionPitching, exhibitionTuning)];
    const pitches = { away: 0, home: 0 };
    for (const { boxScore, event, lineScore, position } of frames) {
      pitches[event.batting === 'away' ? 'home' : 'away']++;
      for (const side of ['home', 'away'] as const) {
        expect(lineScore[side].runs).toBe(position.runs[side]);
        expect(
          lineScore[side].innings.reduce<number>((sum, inning) => sum + (inning ?? 0), 0),
        ).toBe(position.runs[side]);
        expect(boxScore[side].pitching.pitches).toBe(pitches[side]);
      }
    }
    expect(frames[0].event.play).toBeUndefined();
    expect(frames[0].boxScore.away.batting[0].atBats).toBe(0);
    expect(frames[0].lineScore.away.innings).toEqual(Array(9).fill(null));
    const finished = frames.at(-1);
    expect(finished?.lineScore.away).toMatchObject({ runs: 3, errors: 0 });
    expect(finished?.lineScore.home).toMatchObject({ runs: 1, errors: 0 });
    expect(finished?.boxScore.away).toEqual(finished?.result?.away);
    expect(finished?.boxScore.home).toEqual(finished?.result?.home);
  });

  it('reproduces the same pitch log, with different outcomes for another seed', () => {
    const game = run(2000);
    expect(run(2000)).toEqual(game);
    expect(run(2001).plays).not.toEqual(game.plays);
  });

  it('uses the active batter and opposing pitcher profiles in full seeded games', () => {
    const neutral = sampleAwayOffense();
    const slugger = sampleAwayOffense({ contact: -1, power: 1 });
    const groundPitcher = sampleAwayOffense(undefined, { whiff: 1, groundBallTendency: 1 });
    const airPitcher = sampleAwayOffense(undefined, { groundBallTendency: -1 });

    expect(slugger.strikeoutRate).toBeGreaterThan(neutral.strikeoutRate);
    expect(slugger.homerShare).toBeGreaterThan(neutral.homerShare);
    expect(groundPitcher.strikeoutRate).toBeGreaterThan(neutral.strikeoutRate);
    expect(groundPitcher.groundOutShare).toBeGreaterThan(neutral.groundOutShare);
    expect(airPitcher.groundOutShare).toBeLessThan(neutral.groundOutShare);
  });

  it.each([1, 2000, 2001, 2025])(
    'reconciles the plays, line score, and player stats for seed %i',
    (seed) => {
      const game = run(seed);
      expect(game.away.runs).not.toBe(game.home.runs);
      expect(game.away.innings.length).toBeGreaterThanOrEqual(9);

      for (const side of ['away', 'home'] as const) {
        const box = game[side];
        const opponentPitching = game[side === 'away' ? 'home' : 'away'].pitching;
        const offense = game.plays.filter((play) => play.batting === side);
        const runs = offense.reduce((total, play) => total + play.scoredPlayerIds.length, 0);
        const hits = offense.filter(({ outcome }) => isHit(outcome)).length;
        const outs = offense.reduce((total, play) => total + play.outsRecorded, 0);
        const pitches = offense.reduce((total, play) => total + play.pitches.length, 0);
        const walks = offense.filter(({ outcome }) => outcome === 'walk').length;

        expect(box.runs).toBe(runs);
        expect(box.hits).toBe(hits);
        expect(box.fairContacts).toBe(offense.filter(({ contact }) => contact).length);
        expect(box.groundBalls).toBe(
          offense.filter(({ contact }) => contact?.kind === 'groundBall').length,
        );
        expect(box.innings.reduce<number>((sum, inning) => sum + (inning ?? 0), 0)).toBe(runs);
        expect(opponentPitching).toMatchObject({ runs, hits, outs, pitches, walks });
        expect(box.batting.reduce((sum, line) => sum + line.runs, 0)).toBe(runs);
        expect(box.batting.reduce((sum, line) => sum + line.hits, 0)).toBe(hits);
        expect(box.batting.reduce((sum, line) => sum + line.atBats, 0)).toBe(
          offense.length - walks,
        );
      }
    },
  );
});

function sampleAwayOffense(battingProfile?: BatterProfile, pitchingProfile?: PitcherProfile) {
  const { away, home } = exhibitionFixture;
  const plays = Array.from(
    { length: 32 },
    (_, index) =>
      simulateGame(
        {
          ...exhibitionFixture,
          seed: index + 1,
          away: { ...away, lineup: away.lineup.map((player) => ({ ...player, battingProfile })) },
          home: { ...home, startingPitcher: { ...home.startingPitcher, pitchingProfile } },
        },
        exhibitionPitching,
        exhibitionTuning,
      ).plays,
  )
    .flat()
    .filter(({ batting }) => batting === 'away');
  const contactOuts = plays.filter(({ contact, outsRecorded }) => contact && outsRecorded > 0);
  return {
    strikeoutRate: plays.filter(({ outcome }) => outcome === 'strikeout').length / plays.length,
    homerShare:
      plays.filter(({ outcome }) => outcome === 'homeRun').length /
      plays.filter(({ outcome }) => isHit(outcome)).length,
    groundOutShare:
      contactOuts.filter(({ contact }) => contact?.kind === 'groundBall').length /
      contactOuts.length,
  };
}
