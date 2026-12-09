import { expect, it } from 'vitest';
import { exhibitionFixture as base } from '#fixtures/exhibition';
import { gameModifierPolicy } from '#data/simulation/game-modifiers';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { randomFor } from '#helpers/generation/selection';
import type { GameModifierKind } from '#models/game-modifiers';
import {
  chooseGameModifier,
  gameModifierEffects,
  modifierContact,
  modifierPitcher,
  modifierPitching,
} from './game-modifiers.ts';
const eligible = Array.from({ length: 100 }, (_, seed) => seed).find(
  (seed) => randomFor(seed, 'game-modifier/gate')() < 0.1,
)!;
const fixture = { ...base, seed: eligible };
function forced(kind: GameModifierKind) {
  return chooseGameModifier(fixture, {
    ...gameModifierPolicy,
    choices: gameModifierPolicy.choices.filter((choice) => choice.kind === kind),
  })!;
}
it('has one capped gate, the requested weights, and separate repeatable target selection', () => {
  expect(
    Object.fromEntries(gameModifierPolicy.choices.map(({ kind, weight }) => [kind, weight])),
  ).toEqual({
    pitchingDuel: 1,
    slugfest: 1,
    marathon: 1,
    luckyBatter: 2,
    luckyPitcher: 1,
    windyDay: 2,
    rainyDay: 2,
  });
  for (let seed = 0; seed < 1000; seed++) {
    const game = { ...fixture, seed };
    const selected = chooseGameModifier(game, gameModifierPolicy);
    expect(Boolean(selected)).toBe(randomFor(seed, 'game-modifier/gate')() < 0.1);
    expect(chooseGameModifier(game, { ...gameModifierPolicy, chance: 1 })).toEqual(selected);
    expect(chooseGameModifier(game, gameModifierPolicy)).toEqual(selected);
  }
  for (const chance of [0, -1, NaN, Infinity])
    expect(chooseGameModifier(fixture, { ...gameModifierPolicy, chance })).toBeUndefined();
  expect(chooseGameModifier(fixture)).toBeUndefined();
  expect([...fixture.away.lineup, ...fixture.home.lineup].map(({ id }) => id)).toContain(
    forced('luckyBatter').targetId,
  );
  expect([fixture.away.startingPitcher.id, fixture.home.startingPitcher.id]).toContain(
    forced('luckyPitcher').targetId,
  );
  expect(forced('windyDay').targetId).toBeUndefined();
});
it('keeps luck on its selected player and recomputes marathon effects as the lead changes', () => {
  const luck = forced('luckyBatter');
  const score = { batting: 'away' as const, runs: { away: 1, home: 2 } };
  expect(
    gameModifierEffects({ ...fixture, gameModifier: luck }, score, luck.targetId!, 'p'),
  ).toEqual({ contactScale: 4 });
  expect(
    gameModifierEffects({ ...fixture, gameModifier: luck }, score, 'replacement', 'p'),
  ).toBeUndefined();
  const pitcher = forced('luckyPitcher');
  expect(
    gameModifierEffects({ ...fixture, gameModifier: pitcher }, score, 'b', pitcher.targetId!),
  ).toEqual({ whiffScale: 4 });
  expect(
    gameModifierEffects({ ...fixture, gameModifier: pitcher }, score, 'b', 'reliever'),
  ).toBeUndefined();
  const marathon = { ...fixture, gameModifier: forced('marathon') };
  expect(gameModifierEffects(marathon, score, 'b', 'p')).toEqual(marathon.gameModifier.effects);
  expect(
    gameModifierEffects(marathon, { ...score, runs: { away: 2, home: 2 } }, 'b', 'p'),
  ).toBeUndefined();
  expect(
    gameModifierEffects(marathon, { ...score, runs: { away: 3, home: 2 } }, 'b', 'p'),
  ).toBeUndefined();
  expect(
    gameModifierEffects(marathon, { batting: 'home', runs: { away: 3, home: 2 } }, 'b', 'p'),
  ).toEqual(marathon.gameModifier.effects);
});
it('amplifies pitching or batting without mutating frozen player profiles and keeps omitted effects inert', () => {
  const pitcher = fixture.home.startingPitcher;
  const duel = forced('pitchingDuel').effects;
  const before = JSON.stringify(pitcher);
  expect(modifierPitcher(pitcher, duel).pitchingProfile!.command).toBeGreaterThan(
    pitcher.pitchingProfile?.command ?? 0,
  );
  expect(modifierPitching(standardV8.pitching, duel).zoneRate).toBeGreaterThan(
    standardV8.pitching.zoneRate,
  );
  const slug = modifierContact(standardV8, forced('slugfest').effects);
  expect(slug.fairBall.find(([kind]) => kind === 'single')![1]).toBeGreaterThan(
    standardV8.fairBall.find(([kind]) => kind === 'single')![1],
  );
  expect(JSON.stringify(pitcher)).toBe(before);
  expect(modifierPitcher(pitcher)).toBe(pitcher);
  expect(modifierPitching(standardV8.pitching)).toBe(standardV8.pitching);
  expect(modifierContact(standardV8)).toBe(standardV8);
});
