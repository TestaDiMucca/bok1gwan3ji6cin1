import {
  addFixtureParkColumns,
  removeFixtureParkColumns,
} from '#server/infrastructure/storage/fixtures/legacy-park-columns';
import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { seedCompletedMarketSeason } from '#server/baseball/offseason/fixtures/market';
import { openOffseason, missingWindows, readOffseason } from '#server/baseball/offseason/windows/repository';
import { applyOffseasonWrite } from '#server/baseball/offseason/market/repository';
import { awardGroups, awardHistory } from './history.ts';
import {
  awardEffectForCount,
  freezeAwardClocks,
  readAwardEffect,
  resetAwards,
} from './modifiers.ts';
import { capturePlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { reservationSalary } from '#server/baseball/offseason/evaluation/valuation';
import { beginTick } from '#server/baseball/offseason/market/capture';
import { DatabaseSync } from 'node:sqlite';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { awardSchema } from '#server/infrastructure/storage/schema/award-schema';
import { resetCurrentSeasons } from '#server/application/management/world/world-maintenance';

it('blocks atomically, retries once, and preserves roster history and privacy', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  initializeLeague(db, { seed: 71, preset: 'short', league: 'coastal' });
  const season = seedCompletedMarketSeason(db);
  const champion = String(
    db.prepare('SELECT champion_team_id FROM season_playoffs WHERE season_id=?').get(season)!
      .champion_team_id,
  );
  const member = String(
    db
      .prepare('SELECT player_id FROM award_roster_members WHERE season_id=? AND team_id=? LIMIT 1')
      .get(season, champion)!.player_id,
  );
  db.exec(
    "CREATE TRIGGER fail_awards BEFORE INSERT ON season_awards WHEN NEW.season_id='continental-1' BEGIN SELECT raise(ABORT,'test failure'); END",
  );
  openOffseason(db, season, 10);
  expect(readOffseason(db, season)).toBeNull();
  expect(
    db.prepare('SELECT status,reason FROM award_runs WHERE season_id=?').get(season),
  ).toMatchObject({ status: 'blocked', reason: 'test failure' });
  expect(db.prepare('SELECT count(*) AS n FROM season_awards').get()!.n).toBe(0);
  expect(missingWindows(db)).not.toContain(season);
  const other = seedCompletedMarketSeason(db, 'coastal');
  openOffseason(db, other, 15);
  expect(readOffseason(db, other)?.phase).toBe('renewing');
  db.exec('DROP TRIGGER fail_awards');
  inTransaction(db, () =>
    applyOffseasonWrite(db, { kind: 'award-retry', seasonId: season, now: 20 }),
  );
  expect(readOffseason(db, season)?.phase).toBe('renewing');
  const before = db.prepare('SELECT count(*) AS n FROM season_awards').get()!.n;
  openOffseason(db, season, 30);
  expect(db.prepare('SELECT count(*) AS n FROM season_awards').get()!.n).toBe(before);
  expect(awardGroups(db, 'player', [member])[member]).toEqual(
    expect.arrayContaining([expect.objectContaining({ category: 'championshipRing', count: 1 })]),
  );
  expect(readAwardEffect(db, member)).toEqual({ salaryShare: 0.03, desirability: 0.03 });
  expect(freezeAwardClocks(db, [champion])).toEqual([]);
  expect(awardHistory(db, 'player', member, 'championshipRing', 1)?.total).toBe(1);
  const hidden = 'hidden-award-test';
  db.prepare(
    `INSERT INTO players(id,role,player,public_known) SELECT ?,role,player,0 FROM players WHERE id=?`,
  ).run(hidden, member);
  expect(awardHistory(db, 'player', hidden, 'championshipRing', 1)).toBeNull();
  expect(awardGroups(db, 'player', [hidden])[hidden]).toBeUndefined();
  inTransaction(db, () => resetAwards(db, [season]));
  expect(
    db.prepare('SELECT count(*) AS n FROM season_awards WHERE season_id=?').get(season)!.n,
  ).toBe(0);
  expect(readAwardEffect(db, member)).toEqual({ salaryShare: 0, desirability: 0 });
});

it('caps effects by distinct season and resumes clocks only after the awarding league publishes', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 72, preset: 'short' });
  const season = seedCompletedMarketSeason(db);
  openOffseason(db, season, 1);
  const row = db
    .prepare('SELECT player_id,team_id FROM award_roster_members WHERE season_id=? LIMIT 1')
    .get(season)!;
  const player = String(row.player_id),
    team = String(row.team_id);
  db.prepare(
    'INSERT INTO award_modifiers VALUES(?,?,9) ON CONFLICT DO UPDATE SET remaining_innings=9',
  ).run(player, season);
  expect(freezeAwardClocks(db, [team])).toEqual([]);
  db.prepare('UPDATE season_playoffs SET champion_team_id=NULL WHERE season_id=?').run(season);
  expect(freezeAwardClocks(db, [team])).toContainEqual({ playerId: player, seasonId: season });
  expect(readAwardEffect(db, player).salaryShare).toBe(0.03);
});

it('freezes one person-owned asking reference in market snapshots', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 73, preset: 'short' });
  const season = seedCompletedMarketSeason(db);
  openOffseason(db, season, 1);
  const member = db
    .prepare('SELECT player_id FROM award_modifiers WHERE season_id=? LIMIT 1')
    .get(season)!;
  const player = String(member.player_id);
  const teams = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id LIMIT 2')
    .all(season)
    .map((r) => String(r.team_id));
  const snapshots = teams.map((team) => capturePlayerSnapshot(db, 'test', player, team));
  const reference = reservationSalary({ ...snapshots[0], awardEffect: undefined });
  expect(snapshots.map((s) => reservationSalary(s))).toEqual([
    Math.round(reference * 1.03),
    Math.round(reference * 1.03),
  ]);
  expect(awardEffectForCount(50)).toEqual({ salaryShare: 0.06, desirability: 0.06 });
  db.prepare("UPDATE player_contracts SET status='expired' WHERE player_id=?").run(player);
  db.prepare('UPDATE player_memberships SET ended_at=2 WHERE player_id=? AND ended_at IS NULL').run(
    player,
  );
  db.exec('UPDATE offseason_windows SET force_round=1');
  inTransaction(db, () => beginTick(db, 2));
  const frozen = db
    .prepare('SELECT award_effect FROM offseason_tick_players WHERE player_id=?')
    .get(player)!;
  expect(JSON.parse(String(frozen.award_effect))).toEqual({
    salaryShare: 0.03,
    desirability: 0.03,
  });
});

it('marks legacy seasons unavailable without fabricating roster or award history', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(awardSchema)));
  addFixtureParkColumns(db);
  initializeLeague(db, { seed: 74, preset: 'short' });
  const season = seedCompletedMarketSeason(db);
  removeFixtureParkColumns(db);
  applyMigrations(db);
  expect(
    db.prepare('SELECT complete,closed FROM award_roster_tracking WHERE season_id=?').get(season),
  ).toMatchObject({ complete: 0, closed: 1 });
  expect(
    db.prepare('SELECT policy,status FROM award_runs WHERE season_id=?').get(season),
  ).toMatchObject({ policy: 'legacy-unavailable', status: 'complete' });
  openOffseason(db, season, 1);
  expect(readOffseason(db, season)?.phase).toBe('renewing');
  expect(db.prepare('SELECT count(*) AS n FROM season_awards').get()?.n).toBe(0);
});

it('preserves archived award evidence when the next season is reset', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 75, preset: 'short' });
  const season = seedCompletedMarketSeason(db);
  openOffseason(db, season, 1);
  const awards = () =>
    db.prepare('SELECT * FROM season_awards WHERE season_id=? ORDER BY category,slot').all(season);
  const before = awards();
  expect(before.length).toBeGreaterThan(0);
  db.prepare(
    `INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile,schedule_published)
    SELECT 'continental-2',league_id,2,seed,preset,rules,tuning_profile,1 FROM seasons WHERE id=?`,
  ).run(season);
  resetCurrentSeasons(db, 10);
  expect(awards()).toEqual(before);
  expect(db.prepare('SELECT status FROM award_runs WHERE season_id=?').get(season)?.status).toBe(
    'complete',
  );
});
