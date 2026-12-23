import { expect, it } from 'vitest';
import { inTransaction } from '#server/infrastructure/storage/database';
import {
  complete,
  fixture,
  preferences,
  unsignedBatter,
} from '#server/baseball/offseason/market/tests/market-fixture';
import { repairNextRoster } from './repair.ts';
import { unsignedRepairCandidates } from './unsigned-repair.ts';
import { processInSeasonRepair, queueInSeasonRepairs } from './in-season-repair.ts';

it('signs an eligible unsigned player before generating a roster replacement', () => {
  using db = fixture();
  const season = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    season,
  );
  db.prepare("UPDATE club_farm_links SET active=0 WHERE parent_team_id='north-1'").run();
  db.prepare(
    "UPDATE player_memberships SET ended_at=1 WHERE team_id='north-1' AND role='batter' AND slot=13 AND ended_at IS NULL",
  ).run();
  const id = unsignedBatter(db, 'Available');
  inTransaction(db, () => repairNextRoster(db, Date.now()));
  expect(
    db
      .prepare("SELECT outcome,player_id FROM offseason_repair_receipts WHERE team_id='north-1'")
      .get(),
  ).toMatchObject({ outcome: 'signed', player_id: id });
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(id),
  ).toMatchObject({ team_id: 'north-1' });
  expect(
    db
      .prepare("SELECT team_id FROM player_contracts WHERE player_id=? AND status='active'")
      .get(id),
  ).toMatchObject({ team_id: 'north-1' });
});

it('registers an unsigned signing as a medical reserve for the missing position', () => {
  using db = fixture();
  const season = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    season,
  );
  db.prepare("UPDATE club_farm_links SET active=0 WHERE parent_team_id='north-1'").run();
  const catchers = db
    .prepare(
      `SELECT p.id,p.player FROM club_roster p WHERE p.team_id='north-1' AND p.role='batter'
     AND json_extract(p.player,'$.position')='C' ORDER BY p.slot`,
    )
    .all();
  expect(catchers.length).toBeGreaterThan(0);
  const injure = db.prepare(
    'INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES(?,?,NULL,0,10)',
  );
  for (const catcher of catchers) injure.run('north-1', catcher.id);
  const id = unsignedBatter(db, 'Catcher');
  const profile = { ...JSON.parse(String(catchers[0].player)), id, name: 'Catcher Unsigned' };
  db.prepare('UPDATE players SET player=? WHERE id=?').run(JSON.stringify(profile), id);
  inTransaction(db, () => repairNextRoster(db, Date.now()));
  expect(
    db
      .prepare(
        'SELECT r.player_id,x.outcome FROM medical_roster_reserves r JOIN offseason_repair_receipts x ON x.operation_key=r.operation_key WHERE r.team_id=?',
      )
      .get('north-1'),
  ).toMatchObject({ player_id: id, outcome: 'signed' });
});

it('excludes an unsigned pitcher with a recent start from immediate repair', () => {
  using db = fixture();
  const source = db.prepare("SELECT player FROM club_roster WHERE role='pitcher' LIMIT 1").get()!;
  const profile = { ...JSON.parse(String(source.player)), id: 'tired-pitcher' };
  db.prepare('INSERT INTO players(id,role,player,public_known) VALUES(?,?,?,1)').run(
    profile.id,
    'pitcher',
    JSON.stringify(profile),
  );
  db.prepare('INSERT INTO players(id,role,player,public_known) VALUES(?,?,?,1)').run(
    'rested-pitcher',
    'pitcher',
    JSON.stringify({ ...profile, id: 'rested-pitcher' }),
  );
  preferences(db, 'tired-pitcher', 0);
  preferences(db, 'rested-pitcher', 0);
  const carry = db.prepare(
    'INSERT INTO player_workload_carry(player_id,club_id,after_completed,history) VALUES(?,NULL,0,?)',
  );
  carry.run(
    profile.id,
    JSON.stringify([{ id: 'last-game', at: null, pitches: 100, started: true }]),
  );
  const result = unsignedRepairCandidates(
    db,
    'north-1',
    'north-1',
    'pitcher',
    1,
    undefined,
    71,
    'repair/test',
    '',
    Date.now(),
  );
  expect(result.candidates.map(({ id }) => id)).not.toContain(profile.id);
  expect(result.candidates.map(({ id }) => id)).toContain('rested-pitcher');
});

it('queues an injury after a game and signs a replacement during the season', () => {
  using db = fixture();
  db.prepare("UPDATE club_farm_links SET active=0 WHERE parent_team_id='north-1'").run();
  const catchers = db
    .prepare(
      `SELECT id,player FROM club_roster WHERE team_id='north-1' AND role='batter'
     AND json_extract(player,'$.position')='C' ORDER BY slot`,
    )
    .all();
  const injure = db.prepare(
    'INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES(?,?,NULL,0,10)',
  );
  for (const catcher of catchers) injure.run('north-1', catcher.id);
  const id = unsignedBatter(db, 'InSeason');
  db.prepare('UPDATE players SET player=? WHERE id=?').run(
    JSON.stringify({ ...JSON.parse(String(catchers[0].player)), id }),
    id,
  );
  const game = db
    .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? OR away_team_id=? LIMIT 1')
    .get('north-1', 'north-1')!;
  inTransaction(db, () => queueInSeasonRepairs(db, String(game.id)));
  expect(
    db.prepare("SELECT game_id FROM in_season_roster_repairs WHERE team_id='north-1'").get(),
  ).toMatchObject({ game_id: game.id });
  inTransaction(db, () => processInSeasonRepair(db, Date.now(), 'unrelated-team'));
  expect(
    db.prepare("SELECT 1 FROM in_season_roster_repairs WHERE team_id='north-1'").get(),
  ).toBeTruthy();
  inTransaction(db, () => processInSeasonRepair(db, Date.now()));
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(id),
  ).toMatchObject({ team_id: 'north-1' });
});

it('repairs a suspended catcher vacancy without treating the player as injured', () => {
  using db = fixture();
  db.prepare("UPDATE club_farm_links SET active=0 WHERE parent_team_id='north-1'").run();
  const catchers = db
    .prepare(
      `SELECT id,player FROM club_roster WHERE team_id='north-1'
    AND role='batter' AND json_extract(player,'$.position')='C' ORDER BY slot`,
    )
    .all();
  const game = db
    .prepare(
      'SELECT id,season_id FROM scheduled_games WHERE home_team_id=? OR away_team_id=? LIMIT 1',
    )
    .get('north-1', 'north-1')!;
  const suspend = db.prepare(`INSERT INTO discipline_cases
    (id,game_id,actor_id,actor_kind,tactic,season_id,team_id,confirmed_at,games,evidence)
    VALUES(?,?,?,'player','batDoctoring',?,'north-1',1,10,'{}')`);
  for (const catcher of catchers)
    suspend.run(String(catcher.id), game.id, catcher.id, game.season_id);
  const id = unsignedBatter(db, 'Suspension');
  db.prepare('UPDATE players SET player=? WHERE id=?').run(
    JSON.stringify({ ...JSON.parse(String(catchers[0].player)), id }),
    id,
  );
  inTransaction(db, () => queueInSeasonRepairs(db, String(game.id)));
  inTransaction(db, () => processInSeasonRepair(db, Date.now()));
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(id),
  ).toMatchObject({ team_id: 'north-1' });
  expect(
    db.prepare("SELECT count(*) AS n FROM player_injuries WHERE club_id='north-1'").get()?.n,
  ).toBe(0);
});
