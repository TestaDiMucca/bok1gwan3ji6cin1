import { expect, it } from 'vitest';
import type { FarmLink } from '#models/farms';
import { sharesFarmOrganization } from './policy.ts';

it('shares rights symmetrically across an inactive default, explicit affiliate, and lower farm', () => {
  const links: FarmLink[] = [
    { parentTeamId: 'sun', farmTeamId: 'earth-reserve', kind: 'automatic', active: false },
    { parentTeamId: 'sun', farmTeamId: 'earth', kind: 'explicit', active: true },
    { parentTeamId: 'earth', farmTeamId: 'moon', kind: 'automatic', active: true },
  ];
  for (const from of ['sun', 'earth-reserve', 'earth', 'moon'])
    for (const to of ['sun', 'earth-reserve', 'earth', 'moon'])
      expect(sharesFarmOrganization(from, to, links)).toBe(true);
  expect(sharesFarmOrganization('moon', 'outside', links)).toBe(false);
  expect(sharesFarmOrganization('outside', 'earth-reserve', links)).toBe(false);
});
