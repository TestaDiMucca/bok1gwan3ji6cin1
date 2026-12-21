import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { finishCareerIntents, finishManagerRetirements, reviewPlayerYear } from './career.ts';

it('does not promote an injured reserve during a role review', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 84, preset: 'short' });
  const players = db
    .prepare(
      `SELECT p.id,p.player,m.slot FROM player_memberships m
    JOIN players p ON p.id=m.player_id WHERE m.team_id='north-1' AND m.role='batter'
    AND m.ended_at IS NULL ORDER BY m.slot`,
    )
    .all();
  const starter = players[0]!,
    reserve = players[9]!;
  const position = JSON.parse(String(starter.player)).position;
  db.prepare(
    `UPDATE players SET player=json_set(player,'$.battingProfile.contact',-1,
    '$.battingProfile.power',-1,'$.battingProfile.zoneCoverage',-1) WHERE id=?`,
  ).run(starter.id);
  db.prepare(
    `UPDATE players SET player=json_set(player,'$.position',?,'$.trainedPositions',json(?),
    '$.battingProfile.contact',1,'$.battingProfile.power',1,'$.battingProfile.zoneCoverage',1) WHERE id=?`,
  ).run(position, JSON.stringify([position]), reserve.id);
  for (const player of players.slice(9))
    db.prepare(
      'INSERT INTO player_injuries(club_id,player_id,after_completed,games_out) VALUES(?,?,0,5)',
    ).run('north-1', player.id);
  db.prepare(
    "INSERT INTO player_role_reviews(player_id,world_year,status) VALUES(?,2025,'pending')",
  ).run(starter.id);
  inTransaction(db, () => finishCareerIntents(db, Date.now()));
  expect(
    db.prepare('SELECT status FROM player_role_reviews WHERE player_id=?').get(starter.id)?.status,
  ).toBe('unchanged');
  db.prepare('DELETE FROM player_injuries WHERE player_id=?').run(reserve.id);
  db.prepare("UPDATE player_role_reviews SET status='pending' WHERE player_id=?").run(starter.id);
  inTransaction(db, () => finishCareerIntents(db, Date.now()));
  expect(
    db.prepare('SELECT status FROM player_role_reviews WHERE player_id=?').get(starter.id)?.status,
  ).toBe('changed');
});

it('defers automatic retirement through active seasons and continuing contracts', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const season = readSeason(db)!;
  const member = db
    .prepare(
      `SELECT m.player_id,m.team_id FROM player_memberships m
    JOIN player_contracts c ON c.player_id=m.player_id AND c.status='active'
    JOIN teams t ON t.id=m.team_id JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
    WHERE m.ended_at IS NULL AND m.role='batter' AND m.slot>9 AND l.competition_kind='ordinary'
    ORDER BY m.player_id LIMIT 1`,
    )
    .get()!;
  const id = String(member.player_id);
  db.prepare('UPDATE seasons SET started_at=1 WHERE id=?').run(season.id);
  db.prepare(
    "INSERT INTO player_career_intents(player_id,world_year,reason,team_id) VALUES(?,2025,'age',?)",
  ).run(id, member.team_id);
  db.prepare(
    "INSERT INTO player_role_reviews(player_id,world_year,status) VALUES(?,2025,'pending')",
  ).run(id);
  inTransaction(db, () => finishCareerIntents(db, Date.now()));
  expect(
    db.prepare('SELECT status FROM player_role_reviews WHERE player_id=?').get(id)?.status,
  ).toBe('pending');
  db.prepare('INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,?,?)').run(
    season.id,
    '[]',
    member.team_id,
  );
  inTransaction(db, () => finishCareerIntents(db, Date.now()));
  expect(db.prepare('SELECT retired FROM players WHERE id=?').get(id)?.retired).toBe(0);
  expect(
    db.prepare("SELECT status FROM player_contracts WHERE player_id=? AND status='active'").get(id)
      ?.status,
  ).toBe('active');
  expect(db.prepare('SELECT 1 FROM player_career_intents WHERE player_id=?').get(id)).toBeDefined();
});

it('does not let unsigned intents block assigned players in the bounded batch', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 83, preset: 'short' });
  const member = db
    .prepare('SELECT player_id,team_id FROM player_memberships WHERE ended_at IS NULL LIMIT 1')
    .get()!;
  const insert = db.prepare(`INSERT INTO players(id,role,player)
    SELECT ?,role,json_set(player,'$.id',?) FROM players WHERE id=?`);
  const intent = db.prepare(
    "INSERT INTO player_career_intents(player_id,world_year,reason) VALUES(?,2020,'age')",
  );
  for (let i = 0; i < 101; i++) {
    const id = 'unsigned-' + i;
    insert.run(id, id, member.player_id);
    intent.run(id);
  }
  db.prepare(
    "INSERT INTO player_career_intents(player_id,world_year,reason,team_id) VALUES(?,2025,'age',?)",
  ).run(member.player_id, member.team_id);
  inTransaction(db, () => finishCareerIntents(db, Date.now()));
  expect(
    db.prepare('SELECT attempts FROM player_career_intents WHERE player_id=?').get(member.player_id)
      ?.attempts,
  ).toBe(1);
});

it('records one annual review and holds manager exits while aging is paused', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 82, preset: 'short' });
  const player = String(db.prepare('SELECT id FROM players LIMIT 1').get()!.id);
  reviewPlayerYear(db, player, 40, 2025);
  reviewPlayerYear(db, player, 40, 2025);
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM career_year_reviews WHERE person_kind='player' AND person_id=?",
      )
      .get(player)?.n,
  ).toBe(1);
  const manager = String(
    db.prepare('SELECT manager_id FROM manager_time LIMIT 1').get()!.manager_id,
  );
  db.prepare('UPDATE manager_time SET retirement_pending=1 WHERE manager_id=?').run(manager);
  db.exec('UPDATE world_settings SET aging_enabled=0');
  finishManagerRetirements(db);
  expect(
    db
      .prepare('SELECT retirement_pending,retired FROM manager_time WHERE manager_id=?')
      .get(manager),
  ).toMatchObject({ retirement_pending: 1, retired: 0 });
});
