import { expect, it } from 'vitest';
import { standardV24 } from '#data/simulation/profiles/slice1/standard-v24';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from './game.ts';

it('uses the coordinated runner on misses without a second steal decision', () => {
  const tuning = {
    ...standardV24,
    v3: {
      ...standardV24.v3,
      buntAttempt: 0,
      buntStrategy: { ...standardV24.v3.buntStrategy, buntHitChance: 0, showChance: 0 },
      stealSecond: { ...standardV24.v3.stealSecond, attempt: 0 },
      stealThird: { ...standardV24.v3.stealThird, attempt: 0 },
      coordinatedTactics: { ...standardV24.v3.coordinatedTactics, hitAndRunChance: 1 },
    },
  };
  const events = Array.from({ length: 8 }, (_, seed) =>
    [...playGame({ ...exhibitionFixture, seed: seed + 30 }, exhibitionPitching, tuning, 9)].map(
      ({ event }) => event,
    ),
  ).flat();
  const pitches = events.filter((event) => 'pitch' in event && event.pitch?.runnerBreakId);
  expect(
    pitches.some((event) => 'pitch' in event && event.pitch?.outcome === 'inPlay' && event.play),
  ).toBe(true);
  expect(
    pitches.some(
      (event) => 'pitch' in event && event.pitch?.outcome === 'foul' && !event.runnerPlay,
    ),
  ).toBe(true);
  const misses = events.filter(
    (event) => 'pitch' in event && event.pitch?.outcome === 'swingingStrike' && event.runnerPlay,
  );
  expect(misses.length).toBeGreaterThan(0);
  for (const event of misses) {
    if (!('pitch' in event) || !event.pitch) continue;
    expect(event.runnerPlay?.from).toBe(1);
    expect(event.runnerPlay?.runnerId).toBe(event.pitch?.runnerBreakId);
    expect(event.runnerPlay?.timing?.runnerArrivalMs).toBeGreaterThan(0);
    expect(event.runnerPlays).toBeUndefined();
  }
});

it('scores safety squeezes through the ordinary bunt and home-tag paths', () => {
  const tuning = {
    ...standardV24,
    v3: {
      ...standardV24.v3,
      buntAttempt: 0,
      buntStrategy: { ...standardV24.v3.buntStrategy, buntHitChance: 0, showChance: 0 },
      coordinatedTactics: {
        ...standardV24.v3.coordinatedTactics,
        hitAndRunChance: 0,
        safetySqueezeChance: 1,
      },
    },
  };
  const events = Array.from({ length: 160 }, (_, seed) =>
    [...playGame({ ...exhibitionFixture, seed: seed + 80 }, exhibitionPitching, tuning, 9)].map(
      ({ event }) => event,
    ),
  ).flat();
  const bunts = events.filter(
    (event) => 'pitch' in event && event.pitch?.buntAttempt && event.play,
  );
  expect(
    bunts.some(
      (event) =>
        'play' in event &&
        event.play?.outcome === 'sacrificeBunt' &&
        event.play.scoredPlayerIds.length > 0,
    ),
  ).toBe(true);
  expect(
    bunts.some(
      (event) =>
        'play' in event &&
        event.play?.liveBallRulings?.some((ruling) => ruling.kind === 'tag' && ruling.base === 4),
    ),
  ).toBe(true);
});

it('records steals of home and suicide squeeze misses through the incident scorer', () => {
  function run(suicide: boolean) {
    const tuning = {
      ...standardV24,
      v3: {
        ...standardV24.v3,
        buntAttempt: 0,
        buntStrategy: { ...standardV24.v3.buntStrategy, buntHitChance: 0, showChance: 0 },
        coordinatedTactics: {
          ...standardV24.v3.coordinatedTactics,
          hitAndRunChance: 0,
          safetySqueezeChance: 0,
          homeSteal: {
            ...standardV24.v3.coordinatedTactics.homeSteal,
            runnerSeconds: 0.18,
            attempt: suicide ? 0 : 1,
            suicideChance: suicide ? 1 : 0,
          },
        },
      },
    };
    return Array.from({ length: 80 }, (_, seed) => [
      ...playGame({ ...exhibitionFixture, seed: seed + 600 }, exhibitionPitching, tuning, 9),
    ])
      .flat()
      .filter(({ event }) => 'incident' in event && event.incident?.kind === 'stealHome');
  }
  const steals = run(false);
  expect(steals.length).toBeGreaterThan(0);
  expect(
    steals.some(
      ({ event }) => 'incident' in event && event.incident?.actions[0].type === 'advance',
    ),
  ).toBe(true);
  expect(
    steals.some(({ event }) => 'incident' in event && event.incident?.actions[0].type === 'out'),
  ).toBe(true);
  const misses = run(true);
  expect(misses.length).toBeGreaterThan(0);
  for (const { event } of misses) {
    if (!('pitch' in event)) continue;
    expect(['ball', 'calledStrike', 'swingingStrike', 'foulTip']).toContain(event.pitch?.outcome);
  }
});

it('settles a loose ball four before a committed home steal', () => {
  const tuning = {
    ...standardV24,
    v3: {
      ...standardV24.v3,
      incidents: { ...standardV24.v3.incidents, wildPitch: 1, passedBall: 0, maxProbability: 1 },
      coordinatedTactics: {
        ...standardV24.v3.coordinatedTactics,
        homeSteal: { ...standardV24.v3.coordinatedTactics.homeSteal, attempt: 1, suicideChance: 0 },
      },
    },
  };
  let found = 0;
  for (let seed = 0; seed < 30 && !found; seed++) {
    const frames = [...playGame({ ...exhibitionFixture, seed: seed + 900 }, exhibitionPitching, tuning, 9)];
    for (let index = 1; index < frames.length; index++) {
      const event = frames[index].event;
      if (!('pitch' in event) || event.play?.outcome !== 'walk' || event.incident?.kind !== 'wildPitch') continue;
      const before = frames[index - 1].position;
      if (!before.bases[2] || before.bases[0] || before.bases[1]) continue;
      expect(event.incident.actions.some(({ runnerId }) => runnerId === before.bases[2])).toBe(true);
      expect(event.incident.homeStealRunnerId).toBe(before.bases[2]);
      found++;
    }
  }
  expect(found).toBeGreaterThan(0);
});
