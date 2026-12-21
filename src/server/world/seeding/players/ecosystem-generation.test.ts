import { expect, it } from 'vitest';
import { generateDraftPlayer, generateRoster } from './roster.ts';

it('generates women and balanced open rosters across every roster role', () => {
  const options = { teamId: 'test-club', seed: 42, style: 'balanced' as const };
  const women = generateRoster({ ...options, ecosystem: 'women' });
  expect(
    Object.values(women)
      .flat()
      .every(({ gender }) => gender === 'F'),
  ).toBe(true);
  const open = generateRoster({ ...options, ecosystem: 'open' });
  expect(open).toEqual(generateRoster({ ...options, ecosystem: 'open' }));
  for (const players of [
    [...open.lineup, ...open.bench],
    [...open.rotation, ...open.bullpen],
  ]) {
    expect(
      Math.abs(
        players.filter(({ gender }) => gender === 'F').length -
          players.filter(({ gender }) => gender === 'M').length,
      ),
    ).toBeLessThanOrEqual(1);
  }
  expect(
    generateDraftPlayer({
      id: 'draft',
      seed: 42,
      role: 'pitcher',
      ecosystem: 'women',
      locale: 'ja',
    }),
  ).toMatchObject({ gender: 'F', locale: 'ja' });
});
