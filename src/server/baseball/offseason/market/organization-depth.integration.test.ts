import { expect, it } from 'vitest';
import { associatePlayer } from '#server/baseball/players/memberships';
import { fixture, complete, step } from './tests/market-fixture.ts';
import { assignOrganizationDepth } from './organization-depth.ts';
import { inTransaction } from '#server/infrastructure/storage/database';

it('fills distinct open market slots from eligible organization depth before capture', () => {
  using db = fixture();
  const parent = 'north-1';
  const vacancies = db
    .prepare(
      `SELECT player_id AS id FROM player_memberships
       WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL ORDER BY slot DESC LIMIT 2`,
    )
    .all(parent);
  expect(vacancies).toHaveLength(2);
  for (const { id } of vacancies) associatePlayer(db, String(id), null);
  const seasonId = complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0");

  step(db, 30000);

  const moves = db
    .prepare(
      `SELECT player_id AS playerId,to_team_id AS teamId,slot,reason FROM farm_move_receipts
       WHERE operation_key LIKE 'market-depth/%' AND to_team_id=? ORDER BY slot`,
    )
    .all(parent);
  expect(moves).toHaveLength(2);
  expect(moves).toEqual([
    expect.objectContaining({ teamId: parent, slot: 12, reason: 'callup' }),
    expect.objectContaining({ teamId: parent, slot: 13, reason: 'callup' }),
  ]);
  expect(new Set(moves.map(({ playerId }) => playerId)).size).toBe(2);
  expect(
    db
      .prepare(
        "SELECT count(*) AS count FROM player_memberships WHERE team_id=? AND role='batter' AND ended_at IS NULL",
      )
      .get(parent)?.count,
  ).toBe(13);
  const frozen = db
    .prepare('SELECT data,candidates FROM offseason_tick_clubs WHERE tick_id=1 AND team_id=?')
    .get(parent) as { data: string; candidates: string };
  expect(JSON.parse(frozen.data).roster).toHaveLength(25);
  expect(JSON.parse(frozen.candidates)).toEqual([]);
  expect(
    db.prepare('SELECT phase FROM offseason_windows WHERE season_id=?').get(seasonId)?.phase,
  ).toBe('market');
});

it.each(['unfillable', 'frozen'] as const)(
  'continues past a %s club to other organization vacancies',
  (scenario) => {
    using db = fixture();
    const seasonId = complete(db);
    for (const [teamId, slots] of [
      ['north-1', [12, 13]],
      ['south-1', [13]],
    ] as const) {
      for (const slot of slots) {
        const row = db
          .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='batter' AND slot=?")
          .get(teamId, slot)!;
        associatePlayer(db, String(row.id), null);
      }
    }
    if (scenario === 'unfillable')
      db.exec(`INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
      SELECT team_id,id,NULL,0,100 FROM club_roster WHERE team_id='north-1' AND role='batter'`);
    if (scenario === 'frozen') {
      const game = db
        .prepare(
          "SELECT id FROM scheduled_games WHERE (home_team_id='north-1' OR away_team_id='north-1') AND home_team_id<>'south-1' AND away_team_id<>'south-1' LIMIT 1",
        )
        .get()!;
      db.prepare(
        `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
      VALUES(?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0)`,
      ).run(game.id);
    }
    // Both clubs share this scheduling root; movement legality still uses their real farm links.
    const roots = new Map([
      ['north-1', 'root'],
      ['south-1', 'root'],
    ]);
    inTransaction(db, () =>
      assignOrganizationDepth(
        db,
        1,
        [
          {
            tick_id: 1,
            season_id: seasonId,
            phase: 'market',
            round: 0,
            revision: 0,
            draft_revision: 0,
          },
        ],
        roots,
        30000,
      ),
    );
    expect(
      db.prepare("SELECT count(*) AS n FROM farm_move_receipts WHERE to_team_id='south-1'").get()
        ?.n,
    ).toBe(1);
    expect(
      db.prepare("SELECT count(*) AS n FROM farm_move_receipts WHERE to_team_id='north-1'").get()
        ?.n,
    ).toBe(0);
  },
);
