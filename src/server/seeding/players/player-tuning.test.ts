import { expect, it } from 'vitest';
import { playerGeneration } from '#data/generation/player-tuning';
import { randomFor } from '#helpers/generation/selection';
import { generateDraftPlayer, generatePlayerTraits } from './roster.ts';
import { validatePlayerProfile } from '#server/management/players/rosters';
import { openLeagueDatabase } from '#server/storage/database';

it('uses independent deterministic rare draws for elevated traits and both secondary roles', () => {
  const ids = Array.from({ length: 20_000 }, (_, index) => `rare-${index}`);
  const rare = (suffix: string, chance: number) =>
    ids.filter((id) => randomFor(42, `${id}/${suffix}`)() < chance);
  const elevated = rare('elevated-traits', playerGeneration.elevatedTraitsChance);
  const pitchers = rare('two-way-pitching', playerGeneration.twoWayChance);
  const hitters = rare('two-way-batting', playerGeneration.twoWayChance);
  expect(elevated.length).toBeGreaterThan(200);
  expect(elevated.length).toBeLessThan(600);
  expect(pitchers.length).toBeGreaterThan(5);
  expect(pitchers.length).toBeLessThan(50);
  expect(hitters.length).toBeGreaterThan(5);
  expect(hitters.length).toBeLessThan(50);
  for (const id of elevated.slice(0, 10)) {
    const rating = randomFor(42, `${id}/ratings/strength`);
    const baseline =
      Math.round(Math.max(-0.8, Math.min(0.8, (rating() + rating() - 1) * 0.65)) * 100) / 100;
    expect(generatePlayerTraits(42, id).strength).toBe(
      Math.min(1, Math.round((baseline + playerGeneration.elevatedTraitsBonus) * 100) / 100),
    );
  }
  for (const [id, role] of [
    [pitchers[0], 'batter'],
    [hitters[0], 'pitcher'],
  ] as const) {
    const player = generateDraftPlayer({ id, seed: 42, role });
    expect(player.twoWay?.role).toBe(role === 'batter' ? 'pitcher' : 'batter');
    expect(generateDraftPlayer({ id, seed: 42, role })).toEqual(player);
    using db = openLeagueDatabase();
    const saved = validatePlayerProfile(db, id, role, { ...player });
    expect(saved.twoWay).toEqual(player.twoWay);
    const edited = validatePlayerProfile(db, id, role, { ...saved, twoWay: undefined }, saved);
    expect(edited.twoWay).toEqual(player.twoWay);
  }
  const dh = hitters.filter((id) => {
    const player = generateDraftPlayer({ id, seed: 42, role: 'pitcher' });
    return player.twoWay?.role === 'batter' && player.twoWay.position === 'DH';
  });
  expect(dh.length).toBeGreaterThan(hitters.length / 2);
});
