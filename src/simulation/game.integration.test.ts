import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import type { BatterProfile, PitcherProfile } from '#models/player-profile';
import { isHit } from '#simulation/rules/play-resolution';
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
