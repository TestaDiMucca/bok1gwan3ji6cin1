import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { gameModifierPolicy, gameModifierPolicyV2 } from '#data/simulation/game-modifiers';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { chooseGameModifier } from '#simulation/differentiation/game-modifiers';
import { randomFor } from '#helpers/generation/selection';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { displayLeagueGame } from '#server/baseball/league/history/game-display';
import { matchesLiveCheckpoint } from '#server/baseball/league/history/game-checkpoints';
import type { ExhibitionSnapshot } from '#models/exhibition';
import { createPlayback, type FrozenGame } from './playback.ts';
import { spectatorFixture } from './spectator-fixture.ts';
const seed = Array.from({ length: 100 }, (_, value) => value).find(
  (value) => randomFor(value, 'game-modifier/gate')() < 0.1,
)!;
const base = { ...exhibitionFixture, seed };
it.each(gameModifierPolicy.choices)(
  'replays frozen $kind coefficients and keeps them private',
  (choice) => {
    const gameModifier = chooseGameModifier(base, { ...gameModifierPolicy, choices: [choice] })!;
    expect(gameModifier).toBeDefined();
    const frozen: FrozenGame = {
      fixture: { ...base, gameModifier },
      pitchers: exhibitionPitching,
      tuning: standardV8,
      engine: 7,
    };
    const serialized = JSON.stringify(frozen);
    const playback = createPlayback(frozen);
    expect(spectatorFixture(frozen.fixture)).not.toHaveProperty('gameModifier');
    for (let index = 0; index < 73; index++) playback.advance();
    const snapshot = playback.snapshot();
    expect(snapshot).not.toHaveProperty('gameModifier');
    const restored = createPlayback(JSON.parse(serialized) as FrozenGame);
    for (let index = 0; index < 73; index++) restored.advance();
    expect(
      matchesLiveCheckpoint(
        restored.snapshot() as Extract<ExhibitionSnapshot, { status: 'playing' }>,
        JSON.stringify(snapshot),
      ),
    ).toBe(true);
    while (playback.snapshot().status === 'playing') {
      expect(restored.advance()).toEqual(playback.advance());
      expect(restored.snapshot()).toEqual(playback.snapshot());
    }
    expect(playback.snapshot().status).toBe('final');
    expect(JSON.stringify(frozen)).toBe(serialized);
  },
);
it.each(
  gameModifierPolicyV2.choices.filter(({ kind }) => ['blowout', 'losingTheBall'].includes(kind)),
)('replays the frozen $kind modifier through the final result', (choice) => {
  const gameModifier = chooseGameModifier(base, { ...gameModifierPolicyV2, choices: [choice] })!;
  const frozen: FrozenGame = {
    fixture: { ...base, gameModifier },
    pitchers: exhibitionPitching,
    tuning: standardV16,
    engine: 9,
  };
  const serialized = JSON.stringify(frozen);
  const original = createPlayback(frozen);
  for (let index = 0; index < 73; index++) original.advance();
  const replay = createPlayback(JSON.parse(serialized) as FrozenGame);
  for (let index = 0; index < 73; index++) replay.advance();
  expect(replay.snapshot()).toEqual(original.snapshot());
  while (original.snapshot().status === 'playing') {
    expect(replay.advance()).toEqual(original.advance());
  }
  expect(replay.snapshot()).toEqual(original.snapshot());
  expect(original.snapshot().status).toBe('final');
});

it('does not roll from new defaults when replaying an input without a frozen modifier', () => {
  const { gameModifiers: omitted, ...legacy } = standardV8;
  expect(omitted).toBeDefined();
  const inputs = { fixture: base, pitchers: exhibitionPitching, engine: 7 as const };
  const withPolicy = createPlayback({ ...inputs, tuning: standardV8 });
  const withoutPolicy = createPlayback({ ...inputs, tuning: legacy });
  for (let index = 0; index < 100; index++) {
    expect(withPolicy.advance()).toEqual(withoutPolicy.advance());
    expect(withPolicy.snapshot()).toEqual(withoutPolicy.snapshot());
  }
});
it('sanitizes raw historical snapshots even without differentiation enabled', () => {
  using db = openLeagueDatabase();
  const gameModifier = chooseGameModifier(base, gameModifierPolicy)!;
  const game = createPlayback({
    fixture: { ...base, gameModifier },
    pitchers: exhibitionPitching,
    tuning: standardV8,
    engine: 7,
  });
  game.advance();
  const raw = { ...game.snapshot(), gameModifier } as ExhibitionSnapshot;
  expect(displayLeagueGame(db, 'historical', raw)).not.toHaveProperty('gameModifier');
});
