import { describe, expect, it } from 'vitest';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import { simulateGame } from '#simulation/game';
import { generateLeague } from './league.ts';
import { generateDraftPlayer } from '#server/world/seeding/players/roster';

describe('league seeding', () => {
  const full = generateLeague({ seed: 2000, preset: 'full' });

  it('generates repeatable names and varied DH lineups and rotations', () => {
    expect(generateLeague({ seed: 2000, preset: 'full' })).toEqual(full);
    expect(generateLeague({ seed: 2000, preset: 'short' }).rosters).toEqual(full.rosters);
    expect(generateLeague({ seed: 2001, preset: 'full' }).rosters).not.toEqual(full.rosters);
    expect(full.divisions.map(({ teams }) => teams.length)).toEqual([5, 5]);
    expect(new Set(full.rosters.map(({ team }) => team.abbreviation)).size).toBe(10);
    expect(new Set(full.rosters.map(({ style }) => style)).size).toBe(5);

    const players = full.rosters.flatMap(({ lineup, rotation, bench, bullpen }) => [
      ...lineup,
      ...rotation,
      ...bench,
      ...bullpen,
    ]);
    expect(new Set(players.map(({ id }) => id)).size).toBe(250);
    expect(
      players.every(
        ({ name, firstName, lastName }) =>
          firstName &&
          lastName &&
          (name === `${firstName} ${lastName}` || name === `${lastName} ${firstName}`),
      ),
    ).toBe(true);
    expect(new Set(players.map(({ name }) => name)).size).toBeGreaterThan(225);
    expect(
      players.every(
        ({ traits }) =>
          traits &&
          Object.keys(traits).length === 5 &&
          Object.values(traits).every((value) => value >= -1 && value <= 1),
      ),
    ).toBe(true);
    expect(new Set(players.map(({ traits }) => traits?.reads)).size).toBeGreaterThan(30);
    const withoutDh = full.rosters.filter(({ lineup }) =>
      lineup.every(({ position }) => position !== 'DH'),
    );
    expect(withoutDh.length).toBeGreaterThan(0);
    expect(withoutDh.length).toBeLessThan(full.rosters.length);
    for (const { lineup, rotation, bench, bullpen } of full.rosters) {
      const positions = lineup.map(({ position }) => position).sort();
      if (lineup.some(({ position }) => position === 'DH')) {
        expect(positions).toEqual(['1B', '2B', '3B', 'C', 'CF', 'DH', 'LF', 'RF', 'SS']);
      } else {
        expect(positions).toHaveLength(9);
        expect(new Set(positions).size).toBe(8);
        expect([...new Set(positions)]).toEqual(['1B', '2B', '3B', 'C', 'CF', 'LF', 'RF', 'SS']);
      }
      expect(
        new Set(lineup.map(({ battingProfile }) => JSON.stringify(battingProfile))).size,
      ).toBeGreaterThan(1);
      expect(rotation).toHaveLength(5);
      expect(bench).toHaveLength(4);
      expect(bullpen).toHaveLength(7);
      expect(bench.find(({ position }) => position === 'SS' || position === '2B')?.throws).toBe(
        'right',
      );
      expect(rotation.some(({ throws }) => throws === 'left')).toBe(true);
      expect(lineup.find(({ position }) => position === 'C')?.fieldingProfile?.exchange).toBeTypeOf(
        'number',
      );
      for (const { repertoire, quirks } of [...rotation, ...bullpen]) {
        expect(new Set(repertoire.map(({ kind }) => kind)).size).toBe(repertoire.length);
        expect(repertoire.length).toBeGreaterThanOrEqual(2);
        expect(repertoire.length).toBeLessThanOrEqual(5);
        expect(repertoire.every(({ velocity }) => velocity >= 45 && velocity <= 105)).toBe(true);
        if (quirks?.some(({ key }) => key === 'kbSpecialist')) {
          expect(repertoire[0].kind).toBe('knuckleball');
          expect(repertoire[1].kind).toBe('fastball');
        } else {
          expect(['fastball', 'sinker', 'cutter', 'knuckleball']).toContain(repertoire[0].kind);
          expect(
            repertoire.every(
              ({ usage, quality }) =>
                usage !== undefined &&
                usage > 0 &&
                quality !== undefined &&
                quality >= -1 &&
                quality <= 1,
            ),
          ).toBe(true);
        }
      }
    }
  });

  it('passes the actual club lineups, chosen starters and phase rules to the shared engine', () => {
    const [away, home] = full.rosters;
    const game = {
      away: { roster: away, gameNumber: 6 },
      home: { roster: home, gameNumber: 3 },
      seed: 30,
      rules: full.season.rules,
      tuningProfile: full.tuningProfile,
    };
    const { fixture, pitchers, tuning } = leagueGameInputs({ ...game, phase: 'regular' });
    expect(fixture.away.lineup).toHaveLength(9);
    expect(fixture.away.lineup.filter(({ position }) => position === 'DH')).toHaveLength(1);
    expect(fixture.away.startingPitcher).toEqual(away.rotation[0]);
    expect(fixture.home.startingPitcher).toEqual(home.rotation[2]);
    expect(pitchers.home).toBe(home.rotation[2].repertoire);
    expect(fixture.rules.automaticRunner).toBe(true);
    expect(leagueGameInputs({ ...game, phase: 'postseason' }).fixture.rules.automaticRunner).toBe(
      false,
    );
    expect(
      simulateGame(fixture, pitchers, tuning, 3).away.batting.map(({ playerId }) => playerId),
    ).toEqual(fixture.away.lineup.map(({ id }) => id));
  });
});

it('generates mostly field-capable DHs, with fewer DH-only players among younger hitters', () => {
  const players = Array.from({ length: 800 }, (_, seed) =>
    generateDraftPlayer({ id: `dh-spec-${seed}`, seed, role: 'batter', position: 'DH' }),
  ).filter((player) => 'position' in player);
  const under26 = players.filter(({ age }) => age !== undefined && age < 26);
  const over31 = players.filter(({ age }) => age !== undefined && age >= 32);
  const onlyDh = (group: typeof players) =>
    group.filter(({ trainedPositions }) => !trainedPositions?.length).length / group.length;
  expect(onlyDh(players)).toBeGreaterThan(0);
  expect(onlyDh(players)).toBeLessThan(0.12);
  expect(onlyDh(under26)).toBeLessThan(0.05);
  expect(onlyDh(under26)).toBeLessThan(onlyDh(over31));
  expect(players.every(({ age }) => age !== undefined && age >= 19 && age <= 40)).toBe(true);
});
