import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { ExhibitionFixture } from '#models/exhibition';
import type { GameEvent, GameResult, PitchingDecisions, TeamBoxScore } from '#models/game-result';
import { inTransaction } from '#server/storage/database';
import { playerSummary, teamSummary, type CreditContext } from './credits.ts';
import { participation } from './participation.ts';
import { emptySummary, mergeSummary, type SummaryPayload } from './summary-model.ts';

/** Run after final insertion, inside the caller's SQLite writer transaction. */
export function rollupGame(db: DatabaseSync, gameId: string): boolean {
  if (!db.isTransaction) throw new Error('Statistics rollups require a transaction.');
  const row = db
    .prepare(
      `SELECT g.season_id,g.away_season_id,g.phase,g.away_team_id,g.home_team_id,
    r.box_score,r.home_runs_by_batter,r.pitching_decisions,r.counts_stats,r.forfeiting_side,run.inputs,run.snapshot
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    JOIN league_game_runs run ON run.game_id=r.game_id WHERE r.game_id=?`,
    )
    .get(gameId);
  if (!row) return false;
  if (
    !db.prepare('INSERT INTO stats_receipts(game_id) VALUES(?) ON CONFLICT DO NOTHING').run(gameId)
      .changes
  )
    return false;
  if (row.counts_stats) writeGame(db, row, gameId);
  db.prepare('UPDATE stats_progress SET revision=revision+1 WHERE singleton=1').run();
  return true;
}

function writeGame(db: DatabaseSync, row: Record<string, SQLInputValue>, gameId: string) {
  const frozen = JSON.parse(String(row.inputs)) as { fixture: ExhibitionFixture; engine?: number };
  const boxes = JSON.parse(String(row.box_score)) as { away: TeamBoxScore; home: TeamBoxScore };
  const result = (JSON.parse(String(row.snapshot)) as { result?: GameResult }).result;
  const homers = JSON.parse(String(row.home_runs_by_batter)) as Record<string, number>;
  const decisions = row.pitching_decisions
    ? (JSON.parse(String(row.pitching_decisions)) as PitchingDecisions)
    : undefined;
  const events = readPositionEvents(db, gameId, boxes, frozen.engine ?? 1);
  for (const side of ['away', 'home'] as const) {
    const opponent = side === 'away' ? 'home' : 'away';
    const box = boxes[side];
    const teamId = String(side === 'away' ? row.away_team_id : row.home_team_id);
    const seasonId = String(
      side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id,
    );
    const keys = [seasonId, String(row.phase), teamId];
    const context: CreditContext = {
      engine: frozen.engine ?? 1,
      homers,
      starter: frozen.fixture[side].startingPitcher.id,
      decisions,
      opponentHomers: boxes[opponent].batting.reduce(
        (sum, batter) => sum + (homers[batter.playerId] ?? 0),
        0,
      ),
    };
    const won = row.forfeiting_side
      ? row.forfeiting_side !== side
      : box.runs > boxes[opponent].runs;
    const lost = row.forfeiting_side
      ? row.forfeiting_side === side
      : box.runs < boxes[opponent].runs;
    saveSummary(db, 'stats_team_totals', keys, teamSummary(box, context, won, lost));
    for (const [id, positions] of participation(
      box,
      frozen.fixture[side],
      result,
      side,
      context.engine,
      events,
    )) {
      const summary = playerSummary(box, id, context);
      if (!positions.has('P')) {
        summary.pitching = {};
        summary.pitchingMissing = {};
      }
      saveSummary(db, 'stats_player_totals', [...keys, id], summary);
      for (const position of positions)
        db.prepare(
          'INSERT OR IGNORE INTO stats_positions(season_id,phase,team_id,player_id,position) VALUES(?,?,?,?,?)',
        ).run(...keys, id, position);
    }
  }
}

function readPositionEvents(
  db: DatabaseSync,
  gameId: string,
  boxes: { away: TeamBoxScore; home: TeamBoxScore },
  engine: number,
): GameEvent[] {
  if (engine < 5 || (boxes.away.fielding && boxes.home.fielding)) return [];
  return db
    .prepare('SELECT event FROM league_game_events WHERE game_id=? ORDER BY sequence')
    .all(gameId)
    .map((row) => JSON.parse(String(row.event)) as GameEvent);
}

function saveSummary(
  db: DatabaseSync,
  table: 'stats_team_totals' | 'stats_player_totals',
  keys: readonly string[],
  addition: SummaryPayload,
) {
  const identity =
    table === 'stats_player_totals'
      ? 'season_id=? AND phase=? AND team_id=? AND player_id=?'
      : 'season_id=? AND phase=? AND team_id=?';
  const prior = db.prepare(`SELECT * FROM ${table} WHERE ${identity}`).get(...keys);
  const summary = prior
    ? ({
        batting: JSON.parse(String(prior.batting)),
        pitching: JSON.parse(String(prior.pitching)),
        battingMissing: JSON.parse(String(prior.batting_missing)),
        pitchingMissing: JSON.parse(String(prior.pitching_missing)),
      } as SummaryPayload)
    : emptySummary();
  mergeSummary(summary, addition);
  const columns =
    table === 'stats_player_totals'
      ? 'season_id,phase,team_id,player_id'
      : 'season_id,phase,team_id';
  const values: SQLInputValue[] = [
    ...keys,
    JSON.stringify(summary.batting),
    JSON.stringify(summary.pitching),
    JSON.stringify(summary.battingMissing),
    JSON.stringify(summary.pitchingMissing),
  ];
  const gamesColumn = table === 'stats_team_totals' ? ',games' : '';
  if (table === 'stats_team_totals') values.push(Number(prior?.games ?? 0) + 1);
  db.prepare(
    `INSERT OR REPLACE INTO ${table}(${columns},batting,pitching,batting_missing,pitching_missing${gamesColumn}) VALUES(${values.map(() => '?').join(',')})`,
  ).run(...values);
}

/** A bounded writer task; readers consume only the compact summary tables. */
export function backfill(db: DatabaseSync, limit = 50) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50)
    throw new RangeError('Statistics backfill limit must be between 1 and 50.');
  const work = () => {
    const rows = db
      .prepare(
        'SELECT r.game_id FROM league_game_results r LEFT JOIN stats_receipts s ON s.game_id=r.game_id WHERE s.game_id IS NULL ORDER BY r.completed_at,r.game_id LIMIT ?',
      )
      .all(limit);
    for (const row of rows) rollupGame(db, String(row.game_id));
    const ready = !db
      .prepare(
        'SELECT 1 FROM league_game_results r LEFT JOIN stats_receipts s ON s.game_id=r.game_id WHERE s.game_id IS NULL LIMIT 1',
      )
      .get();
    db.prepare(
      'UPDATE stats_progress SET revision=revision+(ready<>?),ready=? WHERE singleton=1',
    ).run(Number(ready), Number(ready));
    const progress = db
      .prepare('SELECT revision,ready FROM stats_progress WHERE singleton=1')
      .get()!;
    return {
      processed: rows.length,
      ready: Boolean(progress.ready),
      revision: Number(progress.revision),
    };
  };
  return db.isTransaction ? work() : inTransaction(db, work);
}
