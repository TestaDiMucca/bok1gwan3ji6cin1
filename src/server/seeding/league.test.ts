import { describe, expect, it } from 'vitest';
import { leagueGameInputs } from '#server/league/game-inputs';
import { simulateGame } from '#simulation/game';
import { generateLeague } from './league.ts';

describe('league seeding', () => {
  const full = generateLeague({ seed: 2000, preset: 'full' });

  it('generates repeatable names and varied DH lineups and rotations', () => {
    expect(generateLeague({ seed: 2000, preset: 'full' })).toEqual(full);
    expect(generateLeague({ seed: 2000, preset: 'short' }).rosters).toEqual(full.rosters);
    expect(generateLeague({ seed: 2001, preset: 'full' }).rosters).not.toEqual(full.rosters);
    expect(full.divisions.map(({ teams }) => teams.length)).toEqual([5, 5]);
    expect(new Set(full.rosters.map(({ team }) => team.abbreviation)).size).toBe(10);
    expect(new Set(full.rosters.map(({ style }) => style)).size).toBe(5);

    const players = full.rosters.flatMap(({ lineup, rotation, bench, bullpen }) => [...lineup, ...rotation, ...bench, ...bullpen]);
    expect(new Set(players.map(({ id }) => id)).size).toBe(250);
    expect(players.every(({ name, firstName, lastName }) => firstName && lastName &&
      (name === `${firstName} ${lastName}` || name === `${lastName} ${firstName}`))).toBe(true);
    expect(new Set(players.map(({ name }) => name)).size).toBeGreaterThan(225);
    expect(players.every(({ traits }) => traits && Object.keys(traits).length === 4 &&
      Object.values(traits).every((value) => value >= -1 && value <= 1))).toBe(true);
    expect(new Set(players.map(({ traits }) => traits?.reads)).size).toBeGreaterThan(30);
    for (const { lineup, rotation, bench, bullpen } of full.rosters) {
      expect(lineup.map(({ position }) => position).sort()).toEqual(['1B', '2B', '3B', 'C', 'CF', 'DH', 'LF', 'RF', 'SS']);
      expect(new Set(lineup.map(({ battingProfile }) => JSON.stringify(battingProfile))).size).toBeGreaterThan(1);
      expect(rotation).toHaveLength(5);
      expect(bench).toHaveLength(4);
      expect(bullpen).toHaveLength(7);
      expect(bench.find(({ position }) => position === '1B')?.throws).toBe('right');
      expect(rotation.some(({ throws }) => throws === 'left')).toBe(true);
      expect(lineup.find(({ position }) => position === 'C')?.fieldingProfile?.exchange).toBeTypeOf('number');
      for (const { repertoire } of rotation) {
        expect(repertoire[0].kind).toBe('fastball');
        expect(new Set(repertoire.map(({ kind }) => kind)).size).toBe(3);
        expect(repertoire.slice(1).every(({ velocity }) => velocity < repertoire[0].velocity)).toBe(true);
      }
    }
  });

  it('passes the actual club lineups, chosen starters and phase rules to the shared engine', () => {
    const [away, home] = full.rosters;
    const game = { away: { roster: away, gameNumber: 6 }, home: { roster: home, gameNumber: 3 },
      seed: 30, rules: full.season.rules, tuningProfile: full.tuningProfile };
    const { fixture, pitchers, tuning } = leagueGameInputs({ ...game, phase: 'regular' });
    expect(fixture.away.lineup).toBe(away.lineup);
    expect(fixture.away.startingPitcher).toEqual(away.rotation[0]);
    expect(fixture.home.startingPitcher).toEqual(home.rotation[2]);
    expect(pitchers.home).toBe(home.rotation[2].repertoire);
    expect(fixture.rules.automaticRunner).toBe(true);
    expect(leagueGameInputs({ ...game, phase: 'postseason' }).fixture.rules.automaticRunner).toBe(false);
    expect(simulateGame(fixture, pitchers, tuning, 3).away.batting.map(({ playerId }) => playerId)).toEqual(
      away.lineup.map(({ id }) => id),
    );
  });
});
