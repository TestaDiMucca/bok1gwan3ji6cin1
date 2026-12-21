import { clubManagerOptions, clubManagerOptionsForClubs } from './assignments.ts';
import { expect, it } from 'vitest';
import { initializeInterleague, initializeLeague } from '#server/baseball/league/repository';
import { managedTeams } from '#server/application/management/leagues/clubs';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

it('loads club-specific manager choices in a bounded number of statements', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const prepare = db.prepare.bind(db);
  let statements = 0;
  db.prepare = (...args: Parameters<typeof db.prepare>) => {
    statements++;
    return prepare(...args);
  };
  const clubs = managedTeams(db, 'continental');
  const listStatements = statements;
  expect(clubs.length).toBeGreaterThan(2);
  // The remaining reads load each club's closure status.
  expect(listStatements).toBeLessThanOrEqual(clubs.length + 3);
  for (const club of clubs) {
    const expected =
      prepare(`SELECT m.id,m.name FROM managers m JOIN manager_time t ON t.manager_id=m.id
      WHERE t.retired=0 AND t.retirement_pending=0 AND NOT EXISTS (
      SELECT 1 FROM season_managers a JOIN seasons s ON s.id=a.season_id
      LEFT JOIN season_playoffs p ON p.season_id=s.id
      WHERE a.manager_id=m.id AND a.team_id<>? AND (s.schedule_published=0 OR (p.champion_team_id IS NULL AND
      s.number=(SELECT max(current.number) FROM seasons current WHERE current.league_id=s.league_id AND current.schedule_published=1)))
      ) ORDER BY m.name COLLATE NOCASE,m.id`).all(club.id);
    expect(club.managerOptions).toEqual(expected);
  }
});

it('matches individual eligibility for twelve clubs across leagues', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 82, preset: 'full' });
  const clubs = db
    .prepare('SELECT team_id FROM season_clubs ORDER BY season_id,team_id LIMIT 12')
    .all()
    .map(({ team_id }) => String(team_id));
  const expected = clubs.map((id) => clubManagerOptions(db, id));
  const prepare = db.prepare.bind(db);
  let statements = 0;
  db.prepare = (...args: Parameters<typeof db.prepare>) => {
    statements++;
    return prepare(...args);
  };
  const actual = clubManagerOptionsForClubs(db, clubs);
  expect(statements).toBeLessThanOrEqual(2);
  expect(clubs.map((id) => actual.get(id))).toEqual(expected);
  const assigned = db
    .prepare('SELECT manager_id,team_id FROM season_managers ORDER BY team_id LIMIT 1')
    .get()!;
  const other = clubs.find((id) => id !== assigned.team_id)!;
  expect(actual.get(other)?.some(({ id }) => id === assigned.manager_id)).toBe(false);
});
