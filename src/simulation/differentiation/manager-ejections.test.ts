import { expect, it } from 'vitest';
import { smallBallerTuning } from '#data/simulation/managers/personalities';
import { randomFor } from '#helpers/generation/selection';
import type { ExhibitionTeam } from '#models/exhibition';
import type { GameEjection } from '#models/game-result';
import { managerQuirksConflict } from '#models/manager-quirks';
import { managerHotheadEjection, mediatorPreventsPlayerEjection } from './manager-ejections.ts';

const playerEjection: GameEjection = {
  side: 'away',
  playerId: 'player',
  role: 'batter',
  reason: 'arguingCall',
};
const manager = (
  quirk: 'mediator' | 'hothead',
  managerAbsent = false,
  strength = 1,
): Pick<
  ExhibitionTeam,
  'managerAbsent' | 'managerQuirks' | 'managerQuirkTuning' | 'managerStrategy'
> => ({
  managerAbsent,
  managerQuirks: [{ key: quirk, strength }],
  managerQuirkTuning: smallBallerTuning,
  managerStrategy: { managerId: 'manager' } as NonNullable<ExhibitionTeam['managerStrategy']>,
});

it('lets Mediator prevent only eligible player ejections with an independent 40% draw', () => {
  const key = '8/manager/mediator-negation-v1/away/manager';
  const preventedSeed = Array.from({ length: 100 }, (_, seed) => seed).find(
    (seed) => randomFor(seed, key)() < 0.4,
  )!;
  const passedSeed = Array.from({ length: 100 }, (_, seed) => seed).find(
    (seed) => randomFor(seed, key)() >= 0.4,
  )!;
  const input = {
    playerEjection,
    manager: manager('mediator'),
    sequence: 8,
  };
  expect(mediatorPreventsPlayerEjection({ ...input, seed: preventedSeed })).toBe(true);
  expect(
    mediatorPreventsPlayerEjection({
      ...input,
      manager: manager('mediator', false, 0.5),
      seed: preventedSeed,
    }),
  ).toBe(true);
  expect(mediatorPreventsPlayerEjection({ ...input, seed: passedSeed })).toBe(false);
  expect(
    mediatorPreventsPlayerEjection({
      ...input,
      manager: { ...manager('mediator'), managerQuirkTuning: undefined },
      seed: preventedSeed,
    }),
  ).toBe(false);
});

it('lets Manager Hothead eject only after a player ejection and rejects the conflicting pairing', () => {
  const key = '8/manager/hothead-ejection-v1/away/manager';
  const seed = Array.from({ length: 100 }, (_, value) => value).find(
    (value) => randomFor(value, key)() < 0.4,
  )!;
  const input = {
    playerEjection,
    manager: manager('hothead'),
    seed,
    sequence: 8,
  };
  expect(managerHotheadEjection(input)).toEqual({
    side: 'away',
    managerId: 'manager',
    reason: 'afterPlayerEjection',
  });
  expect(
    managerHotheadEjection({
      ...input,
      manager: manager('hothead', false, 0.5),
    }),
  ).toEqual({
    side: 'away',
    managerId: 'manager',
    reason: 'afterPlayerEjection',
  });
  expect(managerQuirksConflict('mediator', 'hothead')).toBe(true);
  const conflict = {
    ...manager('hothead'),
    managerQuirks: [
      { key: 'mediator' as const, strength: 1 },
      { key: 'hothead' as const, strength: 1 },
    ],
  };
  expect(mediatorPreventsPlayerEjection({ ...input, manager: conflict })).toBe(false);
  expect(managerHotheadEjection({ ...input, manager: conflict })).toBeUndefined();
  expect(
    managerHotheadEjection({
      ...input,
      manager: manager('hothead', true),
    }),
  ).toBeUndefined();
});
