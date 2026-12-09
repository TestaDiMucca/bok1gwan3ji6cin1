import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { LeagueDivision } from '#models/league/league';
import { generateLeague } from '#server/seeding/league';
import { generateRegularSchedule } from './regular-schedule.ts';

describe('fixed ten-club regular season', () => {
  const { divisions } = generateLeague({ seed: 2000, preset: 'full' });

  it.each([0, 2000, 4294967295])('balances the 162-game season for seed %i', (seed) => {
    const games = generateRegularSchedule(divisions, seed, 'full');
    expect(games).toHaveLength(810);
    expect(generateRegularSchedule(divisions, seed, 'full')).toEqual(games);

    for (let index = 0; index < games.length; index += 15) {
      const [opening, second, third] = [0, 1, 2].map((round) =>
        games.slice(index + round * 5, index + (round + 1) * 5),
      );
      expect(new Set(opening.flatMap(({ homeId, awayId }) => [homeId, awayId])).size).toBe(10);
      const pairings = (slate: typeof games) =>
        slate.map(({ homeId, awayId, slot }) => [homeId, awayId, slot]);
      expect(pairings(second)).toEqual(pairings(opening));
      expect(pairings(third)).toEqual(pairings(opening));
    }

    for (const { teams } of divisions) {
      const opponents = new Set(teams.map(({ id }) => id));
      for (const { id } of teams) {
        const home = games.filter(({ homeId }) => homeId === id);
        const away = games.filter(({ awayId }) => awayId === id);
        expect(home).toHaveLength(81);
        expect(away).toHaveLength(81);
        expect(new Set([...home, ...away].map(({ slate }) => slate)).size).toBe(162);
        const counts = new Map<string, number>();
        for (const { homeId, awayId } of [...home, ...away]) {
          const opponent = homeId === id ? awayId : homeId;
          counts.set(opponent, (counts.get(opponent) ?? 0) + 1);
        }
        expect(
          [...counts].filter(([club]) => opponents.has(club)).map(([, count]) => count),
        ).toEqual([24, 24, 24, 24]);
        expect(
          [...counts]
            .filter(([club]) => !opponents.has(club))
            .map(([, count]) => count)
            .sort((a, b) => a - b),
        ).toEqual([12, 12, 12, 15, 15]);
      }
    }
  });

  it('schedules one home and one away game against three opponents in the short preset', () => {
    const games = generateRegularSchedule(divisions, 2000, 'short');
    expect(games).toHaveLength(30);
    expect(new Set(games.map(({ homeId, awayId }) => `${homeId}/${awayId}`)).size).toBe(30);
    for (const { id } of divisions.flatMap(({ teams }) => teams)) {
      expect(games.filter(({ homeId }) => homeId === id)).toHaveLength(3);
      expect(games.filter(({ awayId }) => awayId === id)).toHaveLength(3);
    }
    expect(generateRegularSchedule(divisions, 2001, 'short')).not.toEqual(games);
    expect(() => generateRegularSchedule([divisions[0]], 2000, 'full')).toThrow(
      'two to four nonempty divisions',
    );
  });

  it.each([
    ['full', '213f12586e4bb0a5b78a8cc54f0172dcdf0d087aaff6d0d7207343121ad23bf3'],
    ['short', 'b76e89e6eb2621801e26b110e57249e0f839a6c4837722d8f53f3d991bb7bcc6'],
  ] as const)('reproduces the published ten-club %s fixture byte for byte', (preset, hash) => {
    const games = generateRegularSchedule(fixtureDivisions(5), 81, preset);
    expect(createHash('sha256').update(JSON.stringify(games)).digest('hex')).toEqual(hash);
  });
});

describe('fixed twelve-club regular season', () => {
  const divisions = fixtureDivisions(6);

  it('plays three-game series with 120 games against division opponents and 81 home games per club', () => {
    const games = generateRegularSchedule(divisions, 81, 'full');
    expect(games).toHaveLength(972);
    expect(generateRegularSchedule(divisions, 81, 'full')).toEqual(games);
    for (const { teams } of divisions) {
      const inDivision = new Set(teams.map(({ id }) => id));
      for (const { id } of teams) {
        const home = games.filter(({ homeId }) => homeId === id);
        const away = games.filter(({ awayId }) => awayId === id);
        expect(home).toHaveLength(81);
        expect(away).toHaveLength(81);
        expect(home.filter(({ awayId }) => inDivision.has(awayId))).toHaveLength(60);
        expect(away.filter(({ homeId }) => inDivision.has(homeId))).toHaveLength(60);
      }
    }
    for (let start = 0; start < games.length; start += 18) {
      const [first, second, third] = [0, 1, 2].map((index) =>
        games
          .slice(start + index * 6, start + (index + 1) * 6)
          .map(({ homeId, awayId, slot }) => [homeId, awayId, slot]),
      );
      expect(first).toEqual(second);
      expect(first).toEqual(third);
    }
  });

  it('plays a reciprocal short schedule against two division rivals and one other opponent', () => {
    const games = generateRegularSchedule(divisions, 81, 'short');
    expect(games).toHaveLength(36);
    expect(new Set(games.map(({ homeId, awayId }) => `${homeId}/${awayId}`)).size).toBe(36);
    for (const { teams } of divisions) {
      const inDivision = new Set(teams.map(({ id }) => id));
      for (const { id } of teams) {
        const home = games
          .filter(({ homeId }) => homeId === id)
          .map(({ awayId }) => awayId)
          .sort();
        const away = games
          .filter(({ awayId }) => awayId === id)
          .map(({ homeId }) => homeId)
          .sort();
        expect(home).toHaveLength(3);
        expect(home.filter((id) => inDivision.has(id))).toHaveLength(2);
        expect(home).toEqual(away);
      }
    }
  });
});

function fixtureDivisions(size: number): LeagueDivision[] {
  return ['north', 'south'].map((id) => ({
    id,
    name: id,
    teams: Array.from({ length: size }, (_, index) => {
      const team = `${id}-${index + 1}`;
      return { id: team, name: team, abbreviation: team, location: team };
    }),
  }));
}
