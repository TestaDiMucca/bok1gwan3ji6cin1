import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { PreferredPlayer } from '#models/league/manager-strategy';
import { reconcilePlan } from './state.ts';

function input() {
  const lineup = exhibitionFixture.away.lineup.map(({ id, position }) => ({
    id,
    position: position === 'P' ? 'DH' : position,
  })) as PreferredPlayer[];
  return {
    lineup,
    rotation: ['one', 'two', 'three'],
    pool: exhibitionFixture.away.lineup,
    managerId: 'manager',
    managerRevision: 1,
  };
}
it('repairs a removed promoted player without discarding other valid preferences or cooldowns', () => {
  const base = input(),
    promoted = { ...base.pool[0], id: 'promoted' };
  const initial = reconcilePlan(undefined, base),
    saved = {
      ...initial,
      completedGames: 7,
      changedAt: { promoted: 6 },
      lineup: [{ ...base.lineup[0], id: promoted.id }, ...base.lineup.slice(1)],
    };
  const kept = reconcilePlan(saved, { ...base, pool: [...base.pool, promoted] });
  expect(kept.lineup[0].id).toBe(promoted.id);
  const repaired = reconcilePlan(kept, base);
  expect(repaired.lineup).toEqual(base.lineup);
  expect(repaired.completedGames).toBe(7);
  expect(repaired.changedAt.promoted).toBe(6);
});
it('resets only edited preferences and preserves the completed-game clock', () => {
  const base = input(),
    initial = reconcilePlan(undefined, base),
    saved = {
      ...initial,
      completedGames: 11,
      changedAt: { [base.lineup[0].id]: 8 },
      lineup: [...initial.lineup].reverse(),
    };
  const rotation = reconcilePlan(saved, { ...base, rotation: [...base.rotation].reverse() });
  expect(rotation.lineup).toEqual(saved.lineup);
  expect(rotation.changedAt).toEqual(saved.changedAt);
  expect(rotation.completedGames).toBe(11);
  expect(rotation.nextDue).toEqual([...base.rotation].reverse());
  const lineup = reconcilePlan(saved, { ...base, lineup: [...base.lineup].reverse() });
  expect(lineup.lineup).toEqual([...base.lineup].reverse());
  expect(lineup.changedAt).toEqual({});
  expect(lineup.completedGames).toBe(11);
  expect(lineup.nextDue).toEqual(saved.nextDue);
});
