import type { DatabaseSync } from 'node:sqlite';
import { generateLeague, type LeagueSeedOptions } from '#server/world/seeding/league';
import { insertRosterPlayers } from '#server/world/seeding/players/store-roster';
import { generateRegularSchedule } from '#simulation/league/regular-schedule';

export function seedLegacyLeague(
  database: DatabaseSync,
  seed: number,
  leagueId?: LeagueSeedOptions['league'],
) {
  const league = generateLeague({ seed, preset: 'short', league: leagueId });
  const { id, number, preset, rules } = league.season;
  database.prepare('INSERT INTO leagues VALUES (?, ?)').run(league.id, league.name);
  database
    .prepare('INSERT INTO seasons VALUES (?, ?, ?, ?, ?, ?, ?, 1)')
    .run(id, league.id, number, seed, preset, JSON.stringify(rules), 'standard-v1');
  const insertDivision = database.prepare('INSERT INTO divisions VALUES (?, ?, ?, ?)');
  const insertTeam = database.prepare(
    'INSERT INTO teams (id,division_id,ordinal,name,location,abbreviation,park,style) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const [divisionIndex, { id, name, teams }] of league.divisions.entries()) {
    insertDivision.run(id, league.id, name, divisionIndex + 1);
    for (const [index, team] of teams.entries()) {
      const roster = league.rosters.find(({ team: club }) => club.id === team.id)!;
      insertTeam.run(
        team.id,
        id,
        index + 1,
        team.name,
        team.location,
        team.abbreviation,
        roster.park,
        roster.style,
      );
      insertRosterPlayers(database, team.id, roster.lineup, roster.rotation, [], []);
    }
  }
  const insertFixture = database.prepare('INSERT INTO scheduled_games VALUES (?, ?, ?, ?, ?, ?)');
  for (const { slate, slot, awayId, homeId } of generateRegularSchedule(
    league.divisions,
    seed,
    preset,
  )) {
    insertFixture.run(`${id}-regular-${slate}-${slot}`, id, slate, slot, awayId, homeId);
  }
}
