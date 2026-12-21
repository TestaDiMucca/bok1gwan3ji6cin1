import { expect, it } from 'vitest';
import { inTransaction } from '#server/infrastructure/storage/database';
import { associatePlayer, assignContractedPlayer } from '#server/baseball/players/memberships';
import { choosePlayerOffer } from '#server/baseball/offseason/evaluation/preferences';
import { fixture, complete, preferences, round } from './market-fixture.ts';
import type { Proposal } from '../models.ts';

it('uses the parent employer for a farm-assigned Loyal player in competing market offers', () => {
  using db = fixture();
  const parent = 'north-1',
    other = 'north-2';
  const farm = String(
    db
      .prepare(
        "SELECT farm_team_id FROM club_farm_links WHERE parent_team_id=? AND kind='automatic'",
      )
      .get(parent)!.farm_team_id,
  );
  const player = String(
    db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot DESC LIMIT 1",
      )
      .get(parent)!.player_id,
  );
  const profile = JSON.parse(
    String(db.prepare('SELECT player FROM players WHERE id=?').get(player)!.player),
  );
  db.prepare('UPDATE players SET player=? WHERE id=?').run(
    JSON.stringify({ ...profile, quirks: [{ key: 'loyal', strength: 1 }] }),
    player,
  );
  inTransaction(db, () => assignContractedPlayer(db, player, farm, 1000, parent, 1));
  associatePlayer(db, player, null, undefined, 2);
  const vacancy = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot DESC LIMIT 1",
    )
    .get(other)!;
  associatePlayer(db, String(vacancy.player_id), null);
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(vacancy.player_id);
  db.prepare(
    `UPDATE players SET retired=1 WHERE id<>? AND NOT EXISTS(
    SELECT 1 FROM player_memberships m WHERE m.player_id=players.id AND m.ended_at IS NULL
  )`,
  ).run(player);
  db.exec('DELETE FROM club_farm_links; UPDATE club_budgets SET annual_budget=1');
  for (const team of [parent, other])
    db.prepare('UPDATE club_budgets SET annual_budget=10000 WHERE team_id=?').run(team);
  preferences(db, player, 0, {
    salary: 1,
    term: 0,
    opportunity: 0,
    prestige: 0,
    hometown: 0,
    scene: 0,
    continuity: 0,
  });
  complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0");
  round(db, 30000);
  const rows = db
    .prepare('SELECT data,status FROM offseason_proposals WHERE player_id=? ORDER BY team_id')
    .all(player);
  const proposals = rows.map((row) => JSON.parse(String(row.data)) as Proposal);
  expect(proposals).toHaveLength(2);
  expect(proposals.find((p) => p.teamId === parent)).toMatchObject({
    continuity: true,
    preferences: { loyalty: 1 },
  });
  expect(proposals.find((p) => p.teamId === other)).toMatchObject({
    continuity: false,
    preferences: { loyalty: 1 },
  });
  const winner = choosePlayerOffer(proposals, proposals[0].preferences, 1);
  expect(rows[proposals.findIndex((p) => p.id === winner?.id)]?.status).toBe('accepted');
});
