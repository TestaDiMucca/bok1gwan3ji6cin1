import { expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { FarmMoveInput } from '#models/farms';
import { openLeagueDatabase, inTransaction } from '#server/storage/database';
import { initializeLeague, readSeason } from '#server/league/repository';
import { freezeGame } from '#server/league/analysis/freeze-game';
import { provisionPendingDefaultFarms } from '#server/farms/provisioning/default-farms';
import { assignFarmPlayer, swapFarmPlayers } from './movements.ts';

function setup(db: DatabaseSync) {
  initializeLeague(db, { seed: 48, preset: 'short' });
  inTransaction(db, () => {
    while (provisionPendingDefaultFarms(db, { farmLimit: 10, playerBatchSize: 25 })) {
      /* bounded fixture population */
    }
  });
  return db
    .prepare(
      'SELECT parent_team_id AS parent,farm_team_id AS farm FROM club_farm_links WHERE active=1 LIMIT 1',
    )
    .get() as { parent: string; farm: string };
}

function move(
  db: DatabaseSync,
  playerId: string,
  fromTeamId: string,
  toTeamId: string,
  slot: number,
): FarmMoveInput {
  return {
    operationKey: 'review/assignment',
    playerId,
    fromTeamId,
    toTeamId,
    slot,
    reason: 'override',
    expectedPlayerRevision: Number(
      db.prepare('SELECT revision FROM players WHERE id=?').get(playerId)?.revision,
    ),
    expectedFromTeamRevision: Number(
      db.prepare('SELECT revision FROM teams WHERE id=?').get(fromTeamId)?.revision,
    ),
    expectedToTeamRevision: Number(
      db.prepare('SELECT revision FROM teams WHERE id=?').get(toTeamId)?.revision,
    ),
  };
}

it('rejects an assignment that removes a starting slot even when destination headcounts fit', () => {
  using db = openLeagueDatabase();
  const { parent, farm } = setup(db);
  const catcher = String(
    db
      .prepare(
        "SELECT p.id FROM club_roster p WHERE team_id=? AND role='batter' AND slot<=9 AND json_extract(player,'$.position')='C'",
      )
      .get(parent)?.id,
  );
  db.prepare(
    "UPDATE player_memberships SET ended_at=1 WHERE team_id=? AND role='batter' AND slot=13 AND ended_at IS NULL",
  ).run(farm);
  const before = db
    .prepare('SELECT team_id,slot FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
    .get(catcher);
  expect(() => assignFarmPlayer(db, move(db, catcher, parent, farm, 13))).toThrow(
    /healthy starting lineup|defensive coverage/,
  );
  expect(
    db
      .prepare('SELECT team_id,slot FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(catcher),
  ).toEqual(before);
  expect(db.prepare('SELECT 1 FROM farm_move_receipts').get()).toBeUndefined();
});

it('allows a reserve move with a legal lineup and keeps the employer guarantee intact', () => {
  using db = openLeagueDatabase();
  const { parent, farm } = setup(db);
  const player = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='batter' AND slot=13")
      .get(parent)?.id,
  );
  db.prepare(
    "UPDATE player_memberships SET ended_at=1 WHERE team_id=? AND role='batter' AND slot=13 AND ended_at IS NULL",
  ).run(farm);
  const contract = db
    .prepare("SELECT * FROM player_contracts WHERE player_id=? AND status='active'")
    .get(player);
  const input = move(db, player, parent, farm, 13);
  assignFarmPlayer(db, input);
  assignFarmPlayer(db, input);
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(player),
  ).toEqual({ team_id: farm });
  expect(
    db.prepare("SELECT * FROM player_contracts WHERE player_id=? AND status='active'").get(player),
  ).toEqual(contract);
  expect(
    db.prepare('SELECT count(*) AS n FROM farm_move_receipts WHERE player_id=?').get(player),
  ).toEqual({ n: 1 });
});

it('commits reciprocal secondary-position swaps and freezes a legal ordinary game', () => {
  using db = openLeagueDatabase();
  const { parent, farm } = setup(db);
  const starter = db.prepare(
    "SELECT id,slot FROM club_roster WHERE team_id=? AND role='batter' AND slot<=9 AND json_extract(player,'$.position')=?",
  );
  const catcher = starter.get(parent, 'C')!;
  const shortstop = starter.get(farm, 'SS')!;
  const update = db.prepare(
    "UPDATE players SET player=json_set(player,'$.secondaryPositions',json(?),'$.trainedPositions',json(?)) WHERE id=?",
  );
  update.run('["SS"]', '["C","SS"]', catcher.id);
  update.run('["C"]', '["SS","C"]', shortstop.id);
  swapFarmPlayers(
    db,
    'review/secondary',
    move(db, String(catcher.id), parent, farm, Number(shortstop.slot)),
    move(db, String(shortstop.id), farm, parent, Number(catcher.slot)),
  );
  const season = readSeason(db)!;
  const game = db
    .prepare(
      'SELECT id,slate,home_team_id AS home,away_team_id AS away FROM scheduled_games WHERE home_team_id=? OR away_team_id=? ORDER BY slate,slot LIMIT 1',
    )
    .get(parent, parent)!;
  const frozen = freezeGame(
    db,
    new Map([[season.id, season]]),
    {
      id: String(game.id),
      seasonId: season.id,
      awaySeasonId: null,
      homeId: String(game.home),
      awayId: String(game.away),
      scheduledAt: null,
      phase: 'regular',
    },
    Number(game.slate),
  );
  const side = game.home === parent ? 'home' : 'away';
  expect(frozen.pregameForfeit).toBeUndefined();
  expect(new Set(frozen.fixture[side].lineup.map(({ position }) => position)).size).toBe(9);
  expect(
    db
      .prepare("SELECT json_extract(player,'$.position') AS position FROM players WHERE id=?")
      .get(shortstop.id),
  ).toEqual({ position: 'SS' });
});

it('rejects moving the last rested arm while the remaining staff is still recovering', () => {
  using db = openLeagueDatabase();
  const { parent, farm } = setup(db);
  const pitchers = db
    .prepare("SELECT id,slot FROM club_roster WHERE team_id=? AND role='pitcher' ORDER BY slot")
    .all(parent);
  const outgoing = String(pitchers.at(-1)!.id);
  for (const { id } of pitchers.slice(0, -1))
    db.prepare(
      'INSERT OR REPLACE INTO player_workload_carry(player_id,club_id,after_completed,history) VALUES(?,?,0,?)',
    ).run(
      String(id),
      parent,
      JSON.stringify([{ id: 'prior', at: null, pitches: 100, started: true }]),
    );
  db.prepare(
    "UPDATE player_memberships SET ended_at=1 WHERE team_id=? AND role='pitcher' AND slot=12 AND ended_at IS NULL",
  ).run(farm);
  expect(() =>
    assignFarmPlayer(db, move(db, outgoing, parent, farm, 12), Date.parse('2026-06-01T20:00:00Z')),
  ).toThrow(/rested available pitcher/);
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(outgoing),
  ).toEqual({ team_id: parent });
});
