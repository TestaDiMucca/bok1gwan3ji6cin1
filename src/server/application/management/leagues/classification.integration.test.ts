import { expect, it } from 'vitest';
import { cityCanHost } from '#models/league/classification';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readLeague, readTeam, readSeason } from '#server/baseball/league/repository';
import { managedLeague } from './drafts.ts';
import { managedTeam, saveManagedLeague, saveManagedTeam } from './clubs.ts';
import { parseMotto } from './classification.ts';

it('allows each league to use one tier below its classification', () => {
  for (const classification of ['sun', 'earth', 'moon'] as const) {
    expect(cityCanHost(classification, 'topLevel')).toBe(true);
    expect(cityCanHost(classification, 'hometownOnly')).toBe(classification === 'moon');
    expect(cityCanHost(classification, 'lowerLevel')).toBe(true);
    expect(cityCanHost(classification, 'moonLevel')).toBe(classification !== 'sun');
  }
  expect(parseMotto('  Ready to play  ')).toBe('Ready to play');
  expect(() => parseMotto('a'.repeat(161))).toThrow();
});

it('edits pre-start season class without rerolling people, locks at first input, and retains historical mottos', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  db.exec("UPDATE world_cities SET host_override='topLevel'");
  // Isolate classification editing from active farm links, which constrain class changes.
  db.exec('UPDATE club_farm_links SET active=0');
  const original = db.prepare('SELECT id,player FROM players ORDER BY id').all();
  let league = managedLeague(db, 'continental');
  saveManagedLeague(db, league.id, {
    ...league,
    classification: 'earth',
    motto: '  First motto  ',
  });
  expect(readSeason(db)?.classification).toBe('earth');
  expect(readLeague(db)?.motto).toBe('First motto');
  const teamId = String(
    db
      .prepare(
        `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary' LIMIT 1`,
      )
      .get()!.id,
  );
  let team = managedTeam(db, teamId);
  saveManagedTeam(db, teamId, { ...team, motto: 'Team motto' });
  expect(readTeam(db, teamId)?.team.motto).toBe('Team motto');
  const gameId = String(db.prepare('SELECT id FROM scheduled_games LIMIT 1').get()!.id);
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES(?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0)`,
  ).run(gameId);
  league = managedLeague(db, league.id);
  expect(league.classLocked).toBe(true);
  expect(() => saveManagedLeague(db, league.id, { ...league, classification: 'moon' })).toThrow(
    'locked',
  );
  saveManagedLeague(db, league.id, { ...league, motto: 'Live motto' });
  expect(readLeague(db)?.motto).toBe('Live motto');
  // An old season keeps the branding captured when it was published.
  db.prepare(
    "INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile) VALUES('next','continental',2,1,'short','{}','standard-v8')",
  ).run();
  expect(readLeague(db, league.id, 0, 1)?.motto).toBe('');
  team = managedTeam(db, teamId);
  saveManagedTeam(db, teamId, { ...team, motto: 'New team motto' });
  expect(readTeam(db, teamId, league.id, 1)?.team.motto).toBe('');
  expect(db.prepare('SELECT id,player FROM players ORDER BY id').all()).toEqual(original);
});

it('preserves current city assignments on cosmetic edits but validates new assignments and class changes', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  // Test city validation without an active farm constraining the class change.
  db.exec('UPDATE club_farm_links SET active=0');
  const teamId = String(
    db
      .prepare(
        `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary' LIMIT 1`,
      )
      .get()!.id,
  );
  const team = managedTeam(db, teamId);
  db.prepare("UPDATE world_cities SET host_override='hometownOnly' WHERE id=?").run(team.cityId);
  expect(() => saveManagedTeam(db, teamId, { ...team, motto: 'Still here' })).not.toThrow();
  const league = managedLeague(db, team.leagueId);
  expect(() => saveManagedLeague(db, league.id, { ...league, classification: 'earth' })).toThrow(
    'host city',
  );
  const other = String(
    db.prepare('SELECT id FROM world_cities WHERE id<>? LIMIT 1').get(team.cityId)!.id,
  );
  db.prepare("UPDATE world_cities SET host_override='moonLevel' WHERE id=?").run(other);
  expect(() => saveManagedTeam(db, teamId, { ...managedTeam(db, teamId), cityId: other })).toThrow(
    'eligible',
  );
});
