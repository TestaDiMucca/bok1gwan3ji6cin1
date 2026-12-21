import type { DatabaseSync } from 'node:sqlite';
import type { GamePhase } from '#models/league/league';
import { readCurrentHittingStreak } from './reader.ts';

function refreshHittingStreak(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  playerId: string,
) {
  const games = readCurrentHittingStreak(db, leagueId, phase, playerId);
  if (games === 0) {
    db.prepare(
      'DELETE FROM stats_current_hitting WHERE league_id=? AND phase=? AND player_id=?',
    ).run(leagueId, phase, playerId);
    return;
  }
  db.prepare(
    `INSERT INTO stats_current_hitting(league_id,phase,player_id,games) VALUES(?,?,?,?)
    ON CONFLICT(league_id,phase,player_id) DO UPDATE SET games=excluded.games`,
  ).run(leagueId, phase, playerId, games);
}

export function refreshGameHittingStreaks(db: DatabaseSync, gameId: string) {
  const changed = db
    .prepare(
      `SELECT DISTINCT s.league_id,o.phase,o.subject_id
    FROM league_streak_observations o JOIN seasons s ON s.id=o.season_id
    JOIN players p ON p.id=o.subject_id
    JOIN leagues l ON l.id=s.league_id
    WHERE o.game_id=? AND o.subject_kind='player' AND l.competition_kind='ordinary'
      AND json_extract(o.observation,'$.hitting')<>'neutral'
      AND (json_extract(o.observation,'$.hitting')='hit' OR EXISTS (
        SELECT 1 FROM stats_current_hitting c WHERE c.league_id=s.league_id
        AND c.phase=o.phase AND c.player_id=o.subject_id))`,
    )
    .all(gameId);
  const pending = db
    .prepare(
      `SELECT DISTINCT c.league_id,c.phase,c.player_id AS subject_id
    FROM scheduled_games g JOIN seasons s ON s.id IN (g.season_id,g.away_season_id)
    JOIN stats_current_hitting c ON c.league_id=s.league_id AND c.phase=g.phase
    JOIN league_streak_games tracked ON tracked.game_id=g.id
    WHERE g.id=? AND (c.games IS NULL OR tracked.batting_complete=0)`,
    )
    .all(gameId);
  const rows = new Map(
    [...changed, ...pending].map((row) => [
      JSON.stringify([row.league_id, row.phase, row.subject_id]),
      row,
    ]),
  );
  for (const row of rows.values())
    refreshHittingStreak(db, String(row.league_id), row.phase as GamePhase, String(row.subject_id));
}

/** Resume by player ID and keep each writer batch small to leave room for game updates. */
export function backfillCurrentHitting(db: DatabaseSync, limit = 10) {
  if (!db.isTransaction) throw new Error('Hitting backfill requires a transaction.');
  const progress = db
    .prepare('SELECT player_id,ready FROM stats_hitting_backfill WHERE singleton=1')
    .get()!;
  if (progress.ready) return;
  const players = db
    .prepare(
      `SELECT DISTINCT o.subject_id
    FROM league_streak_observations o JOIN players p ON p.id=o.subject_id
    JOIN seasons s ON s.id=o.season_id JOIN leagues l ON l.id=s.league_id
    WHERE o.subject_kind='player' AND o.subject_id>? AND l.competition_kind='ordinary'
      AND json_extract(o.observation,'$.hitting')='hit'
    ORDER BY o.subject_id LIMIT ?`,
    )
    .all(String(progress.player_id), limit);
  const leagues = db.prepare(`SELECT DISTINCT s.league_id,o.phase
    FROM league_streak_observations o JOIN seasons s ON s.id=o.season_id
    JOIN leagues l ON l.id=s.league_id
    WHERE o.subject_kind='player' AND o.subject_id=? AND l.competition_kind='ordinary'
      AND json_extract(o.observation,'$.hitting')='hit'`);
  for (const player of players) {
    for (const row of leagues.all(String(player.subject_id)))
      refreshHittingStreak(
        db,
        String(row.league_id),
        row.phase as GamePhase,
        String(player.subject_id),
      );
  }
  db.prepare('UPDATE stats_hitting_backfill SET player_id=?,ready=? WHERE singleton=1').run(
    String(players.at(-1)?.subject_id ?? progress.player_id),
    Number(players.length < limit),
  );
}
