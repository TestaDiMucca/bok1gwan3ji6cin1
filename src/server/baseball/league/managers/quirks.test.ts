import { expect, it } from 'vitest';
import { managerQuirkCatalog, managerQuirksConflict } from '#models/manager-quirks';
import { generatedManagerQuirks, withSignCoordinator } from './quirks.ts';

it('generates deterministic, distinct, non-conflicting manager quirks within catalog ranges', () => {
  const generatedKeys = new Set<string>();
  for (let index = 0; index < 100; index++) {
    const id = `manager-${index}`;
    const quirks = generatedManagerQuirks(id);
    expect(quirks).toEqual(generatedManagerQuirks(id));
    expect(quirks.length).toBeLessThanOrEqual(4);
    expect(new Set(quirks.map(({ key }) => key)).size).toBe(quirks.length);
    for (let position = 1; position < quirks.length; position++) {
      for (const previous of quirks.slice(0, position))
        expect(managerQuirksConflict(previous.key, quirks[position].key)).toBe(false);
    }
    for (const quirk of quirks) {
      generatedKeys.add(quirk.key);
      const definition = managerQuirkCatalog.find(({ key }) => key === quirk.key)!;
      expect(quirk.strength).toBeGreaterThanOrEqual(definition.strength[0]);
      expect(quirk.strength).toBeLessThanOrEqual(definition.strength[1]);
    }
  }
  expect(generatedKeys).toContain('smallBaller');
});

it('generates each configured manager quirk count up to four', () => {
  for (const count of [0, 1, 2, 3, 4]) {
    expect(generatedManagerQuirks(`count-${count}`, [{ count, weight: 1 }])).toHaveLength(count);
  }
});

it('adds rare coordination to existing manager personalities without changing their count', () => {
  const original = [{ key: 'careful' as const, strength: 0.8 }];
  const assigned = Array.from({ length: 1000 }, (_, i) =>
    withSignCoordinator('manager-' + i, original),
  );
  const coordinators = assigned.filter((quirks) => quirks[0].key === 'signCoordinator');
  expect(coordinators.length).toBeGreaterThan(10);
  expect(coordinators.length).toBeLessThan(80);
  expect(assigned.every((quirks) => quirks.length === 1)).toBe(true);
  expect(original[0].key).toBe('careful');
});
