import { expect, it } from 'vitest';
import { managerQuirkCatalog, managerQuirksConflict } from '#models/manager-quirks';
import { generatedManagerQuirks } from './quirks.ts';

it('generates deterministic, distinct manager quirks within catalog ranges', () => {
  const generatedKeys = new Set<string>();
  for (let index = 0; index < 100; index++) {
    const id = `manager-${index}`;
    const quirks = generatedManagerQuirks(id);
    expect(quirks).toEqual(generatedManagerQuirks(id));
    expect(quirks).toHaveLength(2);
    expect(managerQuirksConflict(quirks[0].key, quirks[1].key)).toBe(false);
    for (const quirk of quirks) {
      generatedKeys.add(quirk.key);
      const definition = managerQuirkCatalog.find(({ key }) => key === quirk.key)!;
      expect(quirk.strength).toBeGreaterThanOrEqual(definition.strength[0]);
      expect(quirk.strength).toBeLessThanOrEqual(definition.strength[1]);
    }
  }
  expect(generatedKeys).toContain('smallBaller');
});
