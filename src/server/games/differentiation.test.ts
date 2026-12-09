import { expect, it } from 'vitest';
import { differentiationPolicy } from '#data/differentiation/policy';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { simulateGame } from '#simulation/game';
import { createPlayback, type FrozenGame } from './playback.ts';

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
