import { expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { initializeLeague } from '#server/baseball/league/repository';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import {
  provisionPendingDefaultFarms,
  replaceAutomaticFarmWithAffiliate,
} from '#server/baseball/farms/provisioning/default-farms';
import { applyFarmDecision } from './repository.ts';

function organization(db: DatabaseSync) {
  initializeLeague(db, { seed: 48, preset: 'short' });
  initializeLeague(db, { league: 'coastal', seed: 49, preset: 'short' });
  // Standalone fixtures seed Sun clubs; give this fixture an ordinary Earth tier and Moon depth.
  db.exec(`
    UPDATE leagues SET classification='earth' WHERE id='coastal';
    INSERT INTO leagues(id,name,accent,color,classification,motto,class_locked,archived,competition_kind)
      VALUES('__farm_pool__moon','Moon Farm Pool','forest','#295444','moon','',1,1,'farm');
    INSERT INTO divisions(id,league_id,name,ordinal)
      VALUES('__farm_division__moon','__farm_pool__moon','Farm Clubs',1);
    UPDATE teams SET division_id='__farm_division__moon' WHERE id IN (
      SELECT f.farm_team_id FROM club_farm_links f JOIN teams p ON p.id=f.parent_team_id
      JOIN divisions d ON d.id=p.division_id WHERE d.league_id='coastal' AND f.kind='automatic'
    );
  `);
  inTransaction(db, () => {
    while (provisionPendingDefaultFarms(db, { farmLimit: 10, playerBatchSize: 25 })) {
      /* fixture population */
    }
  });
  const parent = 'north-1';
  const affiliate = String(
    db
      .prepare(
        "SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal' ORDER BY t.id LIMIT 1",
      )
      .get()?.id,
  );
  const moon = String(
    db
      .prepare('SELECT farm_team_id FROM club_farm_links WHERE parent_team_id=? AND active=1')
      .get(affiliate)?.farm_team_id,
  );
  replaceAutomaticFarmWithAffiliate(db, parent, affiliate);
  const source = String(
    db
      .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? OR away_team_id=? LIMIT 1')
      .get(parent, parent)?.id,
  );
  return { parent, affiliate, moon, reserve: `farm:${parent}`, source };
}

function injureCatchers(db: DatabaseSync, team: string) {
  const catchers = db
    .prepare(
      "SELECT id FROM club_roster WHERE team_id=? AND role='batter' AND json_extract(player,'$.position')='C' ORDER BY slot",
    )
    .all(team);
  for (const { id } of catchers)
    db.prepare(
      'INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES(?,?,NULL,0,12)',
    ).run(team, String(id));
}

it('calls a Moon prospect directly to Sun when the intermediate affiliate has no healthy catcher', () => {
  using db = openLeagueDatabase();
  const { parent, affiliate, moon, source } = organization(db);
  injureCatchers(db, parent);
  injureCatchers(db, affiliate);
  inTransaction(db, () =>
    applyFarmDecision(db, source, Date.parse('2026-06-01T20:00:00Z'), 'prepare'),
  );
  const receipt = db
    .prepare(
      "SELECT payload,outcome FROM farm_decision_receipts WHERE parent_team_id=? AND source_game_id=? AND phase='prepare'",
    )
    .get(parent, source)!;
  expect(receipt.outcome).toBe('moved');
  const decision = JSON.parse(String(receipt.payload)) as {
    farmTeamId: string;
    farmPlayerId: string;
  };
  expect(decision.farmTeamId).toBe(moon);
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(decision.farmPlayerId),
  ).toEqual({ team_id: parent });
  inTransaction(db, () =>
    applyFarmDecision(db, source, Date.parse('2026-06-01T20:00:00Z'), 'prepare'),
  );
  expect(
    db
      .prepare('SELECT count(*) AS n FROM farm_move_receipts WHERE operation_key=?')
      .get(`farm-decision:${parent}:${source}:prepare`),
  ).toEqual({ n: 2 });
});

it('fills a public reserve vacancy from the inactive paid farm without demoting anyone into it', () => {
  using db = openLeagueDatabase();
  const { parent, reserve, source } = organization(db);
  db.prepare(
    "UPDATE player_memberships SET ended_at=1 WHERE team_id=? AND role='batter' AND slot=13 AND ended_at IS NULL",
  ).run(parent);
  const before = Number(
    db.prepare('SELECT count(*) AS n FROM club_roster WHERE team_id=?').get(reserve)?.n,
  );
  inTransaction(db, () =>
    applyFarmDecision(db, source, Date.parse('2026-06-01T20:00:00Z'), 'prepare'),
  );
  const receipt = db
    .prepare(
      "SELECT payload,outcome FROM farm_decision_receipts WHERE parent_team_id=? AND source_game_id=? AND phase='prepare'",
    )
    .get(parent, source)!;
  expect(receipt.outcome).toBe('moved');
  const decision = JSON.parse(String(receipt.payload)) as {
    farmPlayerId: string;
    farmTeamId: string;
  };
  expect(decision.farmTeamId).toBe(reserve);
  expect(
    db.prepare('SELECT public_known FROM players WHERE id=?').get(decision.farmPlayerId),
  ).toEqual({ public_known: 1 });
  expect(db.prepare('SELECT count(*) AS n FROM club_roster WHERE team_id=?').get(reserve)).toEqual({
    n: before - 1,
  });
  expect(
    db
      .prepare("SELECT team_id FROM player_contracts WHERE player_id=? AND status='active'")
      .get(decision.farmPlayerId),
  ).toEqual({ team_id: parent });
});
