import { expect, it } from 'vitest';
import { disciplinePolicy } from '#data/simulation/discipline-policy';
import { tacticAdjustment } from './tactics.ts';
import type { FrozenDiscipline } from '#models/discipline';

it('uses only eligible tactics and caps stacked power after return checks', () => {
  const policy = disciplinePolicy('sun');
  const frozen: FrozenDiscipline = {
    policy: {
      ...policy,
      use: { signStealing: 1, spitball: 1, peds: 1, pineTar: 1, batDoctoring: 1 },
    },
    players: {
      batter: {
        tactics: ['signStealing', 'peds', 'pineTar', 'batDoctoring'],
        checked: ['peds'],
        repeatFactor: 1,
      },
      pitcher: { tactics: ['spitball', 'peds'], checked: [], repeatFactor: 1 },
    },
    managers: { away: { id: 'manager', encourages: true } },
  };
  const result = tacticAdjustment(frozen, 1, 1, 0, 'away', 'batter', 'pitcher');
  expect(result.power).toBeCloseTo(policy.cap);
  expect(result.movement).toBe(policy.effect.spitball);
  expect(result.uses).toHaveLength(6);
  expect(result.uses).toContainEqual(
    expect.objectContaining({ actorId: 'batter', tactic: 'signStealing', managerId: 'manager' }),
  );
  expect(result.uses).toContainEqual(
    expect.objectContaining({ actorId: 'batter', tactic: 'peds', checked: true }),
  );
  expect(tacticAdjustment(frozen, 1, 2, 0, 'away', 'batter', 'pitcher').recognition).toBe(
    result.recognition,
  );
  const absent = tacticAdjustment(frozen, 1, 1, 0, 'away', 'batter', 'pitcher', false);
  expect(absent.uses.find(({ tactic }) => tactic === 'signStealing')?.managerId).toBeUndefined();
  const checked = tacticAdjustment(
    { ...frozen, managers: { away: { id: 'manager', encourages: true, checked: true } } },
    1,
    1,
    0,
    'away',
    'batter',
    'pitcher',
  );
  expect(checked.recognition).toBeCloseTo(result.recognition / 2);
  const resting = tacticAdjustment(
    {
      ...frozen,
      players: {
        ...frozen.players,
        batter: { ...frozen.players.batter, cooldown: { signStealing: 0, pineTar: 0 } },
      },
    },
    1,
    1,
    0,
    'away',
    'batter',
    'pitcher',
  );
  expect(resting.uses.some(({ tactic }) => tactic === 'signStealing' || tactic === 'pineTar')).toBe(
    false,
  );
  expect(tacticAdjustment(undefined, 1, 1, 0, 'away', 'batter', 'pitcher').uses).toEqual([]);
});

it('keeps benefits equal across tiers while detection increases', () => {
  const [moon, earth, sun] = (['moon', 'earth', 'sun'] as const).map(disciplinePolicy);
  expect(moon.effect).toEqual(sun.effect);
  expect(moon.detection).toBeLessThan(earth.detection);
  expect(earth.detection).toBeLessThan(sun.detection);
});
