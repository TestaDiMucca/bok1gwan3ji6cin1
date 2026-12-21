import { expect, it } from 'vitest';
import { standardV23 } from '#data/simulation/profiles/slice1/standard-v23';
import { standardV24 } from '#data/simulation/profiles/slice1/standard-v24';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame, simulateGame } from '#simulation/game';

it('keeps observed pitcher rates equal to the official scorecard', () => {
  const result = simulateGame(
    { ...exhibitionFixture, seed: 42 },
    exhibitionPitching,
    standardV24,
    9,
  );
  for (const [batting, fielding] of [
    ['away', 'home'],
    ['home', 'away'],
  ] as const) {
    for (const line of result[fielding].pitchingAppearances ?? []) {
      const opportunities = line.outs + line.hits + line.walks;
      if (!opportunities) continue;
      expect(result.oppositionEvidence?.[batting][line.playerId]).toMatchObject({
        pitcherOpportunities: opportunities,
        pitcherOuts: line.outs,
      });
    }
  }
});

it('records live foul tips and dead foul bunts in deterministic games', () => {
  const tuning = {
    ...standardV24,
    v3: {
      ...standardV24.v3,
      buntAttempt: 1,
      caughtFoulRate: 0,
      foulRules: { tipChance: 1, twoStrikeBuntScale: 1 },
    },
  };
  const games = Array.from({ length: 24 }, (_, seed) => [
    ...playGame({ ...exhibitionFixture, seed }, exhibitionPitching, tuning, 9),
  ]);
  const frames = games.flat();
  const pitches = frames.flatMap(({ event }) =>
    'pitch' in event && event.pitch ? [event.pitch] : [],
  );
  expect(pitches.some((pitch) => pitch.outcome === 'foulTip')).toBe(true);
  expect(pitches.some((pitch) => pitch.outcome === 'foulBunt')).toBe(true);
  for (const { event } of frames) {
    if (!('pitch' in event) || event.pitch?.outcome !== 'foulBunt') continue;
    if (event.pitch.countBefore.strikes === 2) expect(event.play?.outcome).toBe('strikeout');
  }
  expect([...playGame({ ...exhibitionFixture, seed: 9 }, exhibitionPitching, tuning, 9)]).toEqual(
    games[9],
  );
  const legacy = [...playGame(exhibitionFixture, exhibitionPitching, standardV23, 9)];
  expect(
    legacy.some(
      ({ event }) =>
        'pitch' in event && !!event.pitch && ['foulBunt', 'foulTip'].includes(event.pitch.outcome),
    ),
  ).toBe(false);
});

it('scores a blocked home steal without a stolen base and reproduces the game', () => {
  const tuning = {
    ...standardV24,
    v3: {
      ...standardV24.v3,
      homePlateBlock: { chance: 1, windowMs: 100000 },
      coordinatedTactics: {
        ...standardV24.v3.coordinatedTactics,
        hitAndRunChance: 0,
        safetySqueezeChance: 0,
        homeSteal: {
          ...standardV24.v3.coordinatedTactics.homeSteal,
          attempt: 1,
          suicideChance: 0,
          runnerSeconds: 0.18,
        },
      },
    },
  };
  let found = false;
  for (let seed = 600; seed < 620 && !found; seed++) {
    const fixture = { ...exhibitionFixture, seed };
    const frames = [...playGame(fixture, exhibitionPitching, tuning, 9)];
    const blocked = frames.find(({ event }) => event.incident?.kind === 'obstruction');
    if (!blocked) continue;
    found = true;
    expect(blocked.event.incident).toMatchObject({
      plateBlock: { runnerId: expect.any(String) },
      actions: [{ type: 'advance', to: 4 }],
    });
    expect(frames.at(-1)?.result).toEqual(simulateGame(fixture, exhibitionPitching, tuning, 9));
  }
  expect(found).toBe(true);
});
