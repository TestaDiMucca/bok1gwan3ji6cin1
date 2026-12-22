import type { DatabaseSync } from 'node:sqlite';
import type { GamePhase } from '#models/league/league';
import {
  readCurrentQualityStarts,
  readCurrentReachingStreak,
  readCurrentScorelessOuts,
} from './reader.ts';

type Metric = 'reaching' | 'scoreless' | 'quality';
type Target = { league_id: string; phase: GamePhase; player_id: string; metric: Metric };

function refresh(db: DatabaseSync, target: Target) {
  const { league_id: league, phase, player_id: player, metric } = target;
  const value =
    metric === 'reaching'
      ? readCurrentReachingStreak(db, league, phase, player)
      : metric === 'quality'
        ? readCurrentQualityStarts(db, league, phase, player)
        : readCurrentScorelessOuts(db, league, phase, player);
  if (value === 0) {
    db.prepare(
      `DELETE FROM stats_current_extra_streaks
      WHERE league_id=? AND phase=? AND player_id=? AND metric=?`,
    ).run(league, phase, player, metric);
  } else {
    db.prepare(
      `INSERT INTO stats_current_extra_streaks VALUES(?,?,?,?,?)
      ON CONFLICT(league_id,phase,player_id,metric) DO UPDATE SET value=excluded.value`,
    ).run(league, phase, player, metric, value);
  }
}

/** Restore current streaks from retained games after a season reset. */
export function rebuildLeagueExtraStreaks(db: DatabaseSync, league: string) {
  db.prepare('DELETE FROM stats_current_extra_streaks WHERE league_id=?').run(league);
  const targets = db
    .prepare(
      `SELECT DISTINCT s.league_id,o.phase,o.player_id,'reaching' AS metric
    FROM league_game_streak_metrics o JOIN seasons s ON s.id=o.season_id
    WHERE s.league_id=? AND o.metric='reaching'
    UNION SELECT DISTINCT s.league_id,o.phase,o.pitcher_id,'scoreless'
    FROM league_pitching_streak_observations o JOIN seasons s ON s.id=o.season_id
    WHERE s.league_id=?
    UNION SELECT DISTINCT s.league_id,o.phase,o.player_id,'quality'
    FROM league_game_streak_metrics o JOIN seasons s ON s.id=o.season_id
    WHERE s.league_id=? AND o.metric='quality'`,
    )
    .all(league, league, league);
  for (const target of targets) refresh(db, target as Target);
}

export function refreshGameExtraStreaks(db: DatabaseSync, gameId: string) {
  const targets = db
    .prepare(
      `WITH affected AS (
      SELECT s.league_id,o.phase,o.player_id,o.metric,o.result AS actions
      FROM league_game_streak_metrics o JOIN seasons s ON s.id=o.season_id
      WHERE o.game_id=?
      UNION ALL
      SELECT s.league_id,o.phase,o.pitcher_id,'scoreless',o.actions
      FROM league_pitching_streak_observations o JOIN seasons s ON s.id=o.season_id
      WHERE o.game_id=?
    )
    SELECT DISTINCT a.league_id,a.phase,a.player_id,a.metric FROM affected a
    JOIN players p ON p.id=a.player_id JOIN leagues l ON l.id=a.league_id
    WHERE l.competition_kind='ordinary' AND (instr(a.actions,'+')>0 OR EXISTS (
      SELECT 1 FROM stats_current_extra_streaks c WHERE c.league_id=a.league_id
        AND c.phase=a.phase AND c.player_id=a.player_id AND c.metric=a.metric))
    UNION
    SELECT c.league_id,c.phase,c.player_id,c.metric FROM scheduled_games g
    JOIN seasons s ON s.id IN (g.season_id,g.away_season_id)
    JOIN stats_current_extra_streaks c ON c.league_id=s.league_id AND c.phase=g.phase
    JOIN league_streak_games b ON b.game_id=g.id
    JOIN league_pitching_streak_games p ON p.game_id=g.id
    WHERE g.id=? AND (c.value IS NULL OR (c.metric='scoreless' AND p.complete=0)
      OR (c.metric='reaching' AND b.batting_complete=0))`,
    )
    .all(gameId, gameId, gameId);
  for (const target of targets) refresh(db, target as Target);
}

/** Small batches leave the writer available for live game updates. */
export function backfillExtraStreaks(db: DatabaseSync, limit = 10) {
  if (!db.isTransaction) throw new Error('Streak backfill requires a transaction.');
  const progress = db
    .prepare('SELECT player_id,ready FROM stats_extra_streak_backfill WHERE singleton=1')
    .get()!;
  if (progress.ready) return;
  const players = db
    .prepare(
      `SELECT DISTINCT o.pitcher_id AS id FROM league_pitching_streak_observations o
      JOIN players p ON p.id=o.pitcher_id JOIN seasons s ON s.id=o.season_id
      JOIN leagues l ON l.id=s.league_id AND l.competition_kind='ordinary'
      WHERE o.pitcher_id>? AND instr(o.actions,'+')>0
    ORDER BY id LIMIT ?`,
    )
    .all(String(progress.player_id), limit);
  const targets =
    db.prepare(`SELECT DISTINCT s.league_id,o.phase,o.pitcher_id AS player_id,'scoreless' AS metric
      FROM league_pitching_streak_observations o JOIN seasons s ON s.id=o.season_id
      JOIN leagues l ON l.id=s.league_id JOIN players p ON p.id=o.pitcher_id
      WHERE o.pitcher_id=? AND l.competition_kind='ordinary' AND instr(o.actions,'+')>0`);
  for (const player of players)
    for (const target of targets.all(String(player.id))) refresh(db, target as Target);
  db.prepare('UPDATE stats_extra_streak_backfill SET player_id=?,ready=? WHERE singleton=1').run(
    String(players.at(-1)?.id ?? progress.player_id),
    Number(players.length < limit),
  );
}
