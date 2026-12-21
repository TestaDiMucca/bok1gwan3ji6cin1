import { expect, it } from 'vitest';
import { differentiationPolicy } from '#data/differentiation/policy';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { simulateGame } from '#simulation/game';
import { createPlayback, type FrozenGame } from './playback.ts';
import { standardV12 } from '#data/simulation/profiles/slice1/standard-v12';

it('keeps private modifiers out of spectator snapshots and replays the same frozen differentiated game', () => {
  const fixture = {
    ...exhibitionFixture,
    differentiation: { modifiers: true, quirks: true },
    differentiationPolicy,
    home: {
      ...exhibitionFixture.home,
      startingPitcher: {
        ...exhibitionFixture.home.startingPitcher,
        quirks: [{ key: 'kbSpecialist', strength: 1 }] as const,
      },
    },
    away: {
      ...exhibitionFixture.away,
      modifiers: [{ kind: 'hot', magnitude: 0.1, remainingInnings: 27 }] as const,
    },
  };
  const frozen: FrozenGame = {
    fixture,
    pitchers: exhibitionPitching,
    engine: 7,
    tuning: leagueTuningProfiles['standard-v8'],
  };
  const playback = createPlayback(frozen);
  expect(JSON.stringify(playback.snapshot())).not.toContain('modifiers');
  expect(JSON.stringify(playback.snapshot())).not.toContain('differentiationPolicy');
  while (playback.snapshot().status === 'playing') playback.advance();
  const final = playback.snapshot();
  expect(final.status).toBe('final');
  if (final.status !== 'final') throw new Error('Expected final snapshot');
  expect(final.result).toEqual(simulateGame(fixture, frozen.pitchers, frozen.tuning, 7));
  const restored = createPlayback(JSON.parse(JSON.stringify(frozen)) as FrozenGame);
  while (restored.snapshot().status === 'playing') restored.advance();
  expect(restored.snapshot()).toEqual(final);
  const terminalCursor = final.latest!.sequence;
  const lateRestore = createPlayback(JSON.parse(JSON.stringify(frozen)) as FrozenGame);
  for (let cursor = 0; cursor < terminalCursor - 1; cursor++) lateRestore.advance();
  expect(lateRestore.advance()).toEqual(final.latest);
  expect(lateRestore.snapshot()).toEqual(final);
  expect(
    final.result.plays.some(({ pitches }) => pitches.some(({ kind }) => kind === 'knuckleball')),
  ).toBe(true);

  expect(fixture.away.modifiers[0].remainingInnings).toBe(27);
});

it('replays a game affected by shaken pitchers from frozen inputs', () => {
  const club = (team: typeof exhibitionFixture.home) => ({
    ...team,
    startingPitcher: {
      ...team.startingPitcher,
      traits: { ...team.startingPitcher.traits, composure: -1 },
    },
    ...(team.available && {
      available: {
        ...team.available,
        relief: team.available.relief.map((player) => ({
          ...player,
          traits: { ...player.traits, composure: -1 },
        })),
      },
    }),
  });
  const tuning = {
    ...standardV12,
    v3: { ...standardV12.v3, composure: { ...standardV12.v3.composure, shakenChance: 1 } },
  };
  const base = {
    ...exhibitionFixture,
    differentiation: { modifiers: true, quirks: true },
    differentiationPolicy,
    away: club(exhibitionFixture.away),
    home: club(exhibitionFixture.home),
  };
  const disabled = {
    ...tuning,
    v3: { ...tuning.v3, composure: { ...tuning.v3.composure, shakenChance: 0 } },
  };
  const seed = Array.from({ length: 15 }, (_, index) => 2000 + index).find((value) => {
    const fixture = { ...base, seed: value };
    return (
      JSON.stringify(simulateGame(fixture, exhibitionPitching, tuning, 9)) !==
      JSON.stringify(simulateGame(fixture, exhibitionPitching, disabled, 9))
    );
  });
  expect(seed).toBeDefined();
  const frozen: FrozenGame = {
    fixture: { ...base, seed: seed! },
    pitchers: exhibitionPitching,
    engine: 9,
    tuning,
  };
  const first = createPlayback(frozen);
  while (first.snapshot().status === 'playing') first.advance();
  const restored = createPlayback(JSON.parse(JSON.stringify(frozen)) as FrozenGame);
  while (restored.snapshot().status === 'playing') restored.advance();
  expect(restored.snapshot()).toEqual(first.snapshot());
});
