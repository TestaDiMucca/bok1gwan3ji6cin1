import { expect, it } from 'vitest';
import { inTransaction } from '#server/infrastructure/storage/database';
import { fixture, complete, unsignedBatter } from './tests/market-fixture.ts';
import { beginTick } from './capture.ts';
import { reviewNextFarm } from './farm-acquisitions.ts';

it('acquires at most one public player for an automatic farm and keeps the replaced player private', () => {
  using db = fixture();
  complete(db);
  const player = unsignedBatter(db, 'Prospect');
  db.prepare(
    `UPDATE players SET player=json_set(player,'$.battingProfile.contact',1,
    '$.battingProfile.power',1,'$.battingProfile.zoneCoverage',1) WHERE id=?`,
  ).run(player);
  db.exec(`UPDATE players SET player=json_set(player,'$.battingProfile.contact',-1,
    '$.battingProfile.power',-1,'$.battingProfile.zoneCoverage',-1)
    WHERE public_known=0 AND role='batter';
    UPDATE club_budgets SET annual_budget=1000000000;
    UPDATE offseason_windows SET phase='market',round=0,next_due=0,paused=0;
    UPDATE offseason_clock SET next_due=0,paused=0 WHERE id=1;`);
  inTransaction(db, () => beginTick(db, 1));
  const tick = Number(
    db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick,
  );
  inTransaction(db, () => expect(reviewNextFarm(db, tick, 'continental-1', 2)).toBe(true));
  const review = db
    .prepare('SELECT * FROM farm_market_reviews WHERE season_id=? ORDER BY farm_team_id LIMIT 1')
    .get('continental-1')!;
  expect(review.player_id).toBe(player);
  expect(review.replaced_player_id).toBeTruthy();
  expect(
    db.prepare('SELECT public_known FROM players WHERE id=?').get(String(review.replaced_player_id))
      ?.public_known,
  ).toBe(0);
  const contract = db
    .prepare("SELECT team_id FROM player_contracts WHERE player_id=? AND status='active'")
    .get(player);
  expect(contract?.team_id).toBe('north-1');
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(player)?.team_id,
  ).toBe(review.farm_team_id);
  expect(
    db
      .prepare('SELECT count(*) AS n FROM farm_market_reviews WHERE season_id=? AND farm_team_id=?')
      .get('continental-1', String(review.farm_team_id))?.n,
  ).toBe(1);
  inTransaction(db, () => reviewNextFarm(db, tick, 'continental-1', 3));
  expect(
    db
      .prepare('SELECT count(*) AS n FROM farm_market_reviews WHERE season_id=? AND farm_team_id=?')
      .get('continental-1', String(review.farm_team_id))?.n,
  ).toBe(1);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
