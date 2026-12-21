import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import {
  ensureDefaultFarm,
  provisionPendingDefaultFarms,
} from '#server/baseball/farms/provisioning/default-farms';
import { applyFarmDecision } from './repository.ts';
import { settleTrade, tradeClub } from '#server/baseball/offseason/trades/settlement';
import { tradePolicy } from '#data/offseason/trade-policy';

it('fills a genuine roster vacancy through the shared assignment service', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 48, preset: 'short' });
  const parent = 'north-1';
  const farm = ensureDefaultFarm(db, parent);
  inTransaction(db, () => {
    while (provisionPendingDefaultFarms(db, { farmLimit: 50, playerBatchSize: 25 })) {
      /* Complete the fixture roster. */
    }
  });
  db.prepare(
    "UPDATE player_memberships SET ended_at=1 WHERE team_id=? AND role='batter' AND slot=13 AND ended_at IS NULL",
  ).run(parent);
  const source = String(
    db
      .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? OR away_team_id=? LIMIT 1')
      .get(parent, parent)!.id,
  );
  inTransaction(db, () => applyFarmDecision(db, source, Date.parse('2026-06-01T20:00:00Z')));
  const receipt = db
    .prepare("SELECT * FROM farm_move_receipts WHERE operation_key LIKE 'farm-vacancy:%'")
    .get()!;
  expect(receipt.from_team_id).toBe(farm);
  expect(receipt.to_team_id).toBe(parent);
  expect(receipt.slot).toBe(13);
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM player_memberships WHERE team_id=? AND role='batter' AND slot=13 AND ended_at IS NULL",
      )
      .get(parent)?.n,
  ).toBe(1);
});

it('moves a sustained underperformer through the normal assignment path without changing contracts', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 48, preset: 'short' });
  const parent = 'north-1';
  const farm = ensureDefaultFarm(db, parent);
  inTransaction(db, () => {
    while (provisionPendingDefaultFarms(db, { farmLimit: 50, playerBatchSize: 25 })) {
      /* Complete the fixture roster. */
    }
  });
  const league = db
    .prepare(
      `SELECT l.id,l.classification FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
    )
    .get(farm)!;
  const farmSeason = `farm-period:${league.classification}:2026`;
  db.prepare(
    `INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile,classification)
    VALUES(?,?,2026,48,'short','{}','fixture',?)`,
  ).run(farmSeason, league.id, league.classification);
  const catcher = db.prepare(`SELECT id FROM club_roster WHERE team_id=? AND role='batter'
    AND json_extract(player,'$.position')='C' ORDER BY slot LIMIT 1`);
  const weak = String(catcher.get(parent)!.id),
    strong = String(catcher.get(farm)!.id);
  const otherParent = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id='south-1' AND role='batter' LIMIT 1")
      .get()!.id,
  );
  const otherFarm = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='batter' AND id<>? LIMIT 1")
      .get(farm, strong)!.id,
  );
  db.prepare(
    "UPDATE players SET player=json_set(player,'$.battingProfile.contact',?, '$.battingProfile.power',?) WHERE id=?",
  ).run(-0.8, -0.8, weak);
  db.prepare(
    "UPDATE players SET player=json_set(player,'$.battingProfile.contact',?, '$.battingProfile.power',?) WHERE id=?",
  ).run(0.8, 0.8, strong);
  db.exec('UPDATE player_readiness SET readiness=0');
  const stats = db.prepare(
    "INSERT OR REPLACE INTO stats_player_totals VALUES(?,'regular',?,?,?,'{}','{}','{}')",
  );
  const batting = (pa: number, h: number, tb: number) =>
    JSON.stringify({ pa, ab: pa, h, tb, bb: 0, hbp: 0, sf: 0 });
  stats.run('continental-1', parent, weak, batting(120, 10, 10));
  stats.run('continental-1', 'south-1', otherParent, batting(120, 40, 60));
  stats.run(farmSeason, farm, strong, batting(120, 50, 100));
  stats.run(farmSeason, farm, otherFarm, batting(120, 25, 35));
  const games = db
    .prepare(
      "SELECT id FROM scheduled_games WHERE season_id='continental-1' AND (home_team_id=? OR away_team_id=?) ORDER BY slate,slot LIMIT 3",
    )
    .all(parent, parent)
    .map((row) => String(row.id));
  const run =
    db.prepare(`INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'final',9,'home',1,2,1,2,0,0)`);
  const result = db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,?,'{}','{}')",
  );
  run.run(games[0]);
  result.run(games[0], 1);
  const now = Date.parse('2026-06-01T20:00:00Z');
  inTransaction(db, () => applyFarmDecision(db, games[1], now));
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(weak)?.team_id,
  ).toBe(parent);
  stats.run('continental-1', parent, weak, batting(140, 12, 12));
  run.run(games[1]);
  result.run(games[1], 2);
  const contracts = db
    .prepare('SELECT * FROM player_contracts WHERE player_id IN (?,?) ORDER BY id')
    .all(weak, strong);
  const beforeTrade = tradeClub(db, parent, 'continental-1', 'midseason')!;
  const otherClub = tradeClub(db, 'south-1', 'continental-1', 'midseason')!;
  inTransaction(db, () => applyFarmDecision(db, games[2], now));
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(weak)?.team_id,
  ).toBe(farm);
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(strong)?.team_id,
  ).toBe(parent);
  expect(
    db
      .prepare('SELECT * FROM player_contracts WHERE player_id IN (?,?) ORDER BY id')
      .all(weak, strong),
  ).toEqual(contracts);
  expect(() =>
    inTransaction(db, () =>
      settleTrade(
        db,
        {
          key: 'stale-after-farm-move',
          a: beforeTrade,
          b: otherClub,
          fromA: [weak],
          fromB: [otherParent],
          playerRevisions: {},
          evidence: { policy: tradePolicy.version, gainA: 100, gainB: 100 },
        },
        now,
      ),
    ),
  ).toThrow('changed');
  inTransaction(db, () => applyFarmDecision(db, games[2], now));
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM farm_move_receipts WHERE player_id IN (?,?) AND operation_key LIKE 'farm-decision:%'",
      )
      .get(weak, strong)?.n,
  ).toBe(2);
});
