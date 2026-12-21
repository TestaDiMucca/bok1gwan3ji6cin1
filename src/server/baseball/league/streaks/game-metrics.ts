import type { DatabaseSync } from 'node:sqlite';
import type { TeamBoxScore } from '#models/game-result';
import type { PlayerObservation } from './observations.ts';
import type { GamePhase } from '#models/league/league';
import type { LeagueEcosystem } from '#models/league/ecosystem';
import type { RecordTier } from '#models/records';

export type GameMetric = 'reaching' | 'quality';
type Result = '+' | '-' | '?';

/** A quality start requires 18 outs and at most three earned runs charged to the starter. */
export function qualityStartResult(outs: number, earnedRuns: number | undefined): Result {
  if (!Number.isInteger(outs) || outs < 0) return '?';
  if (outs < 18) return '-';
  if (earnedRuns == null || !Number.isInteger(earnedRuns) || earnedRuns < 0) return '?';
  return earnedRuns <= 3 ? '+' : '-';
}

export function recordGameMetrics(
  db: DatabaseSync,
  game: string,
  season: string,
  phase: string,
  batters: ReadonlyMap<string, PlayerObservation>,
  pitching: TeamBoxScore | undefined,
  starter: string | undefined,
) {
  const insert = db.prepare(
    'INSERT INTO league_game_streak_metrics VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING',
  );
  for (const [player, { reaching }] of batters)
    insert.run(game, season, phase, player, 'reaching', reaching || '0');
  if (!starter) return;
  const appearance = pitching?.pitchingAppearances?.find(
    (p) => p.playerId === starter && p.started,
  );
  const result = appearance
    ? qualityStartResult(appearance.outs, appearance.details?.earnedRuns)
    : '?';
  insert.run(game, season, phase, starter, 'quality', result);
}

/** Read games in schedule order, including unresolved earlier games as unknown. */
export function gameMetricRows(
  db: DatabaseSync,
  league: string,
  phase: GamePhase,
  player: string,
  metric: GameMetric,
  historical = false,
  ecosystem?: LeagueEcosystem,
  tier?: RecordTier,
) {
  const scope = `${ecosystem ? ` AND s.ecosystem='${ecosystem}'` : ''}${tier ? ` AND s.classification='${tier}'` : ''}`;
  return db
    .prepare(
      `
    WITH known AS (
      SELECT m.result,s.number,g.slate,g.calendar_slot,g.id
      FROM league_game_streak_metrics m JOIN seasons s ON s.id=m.season_id
      JOIN season_schedule g ON g.id=m.game_id AND g.calendar_season_id=m.season_id
      WHERE s.league_id=? AND m.phase=? AND m.player_id=? AND m.metric=? ${scope}
        AND (? OR NOT EXISTS (SELECT 1 FROM league_game_metric_boundaries b WHERE b.league_id=s.league_id AND b.phase=m.phase
          AND (s.number,g.slate,g.calendar_slot,g.id)<=(b.season_number,b.slate,b.calendar_slot,b.game_id)))
    )
    SELECT result,number,slate,calendar_slot,id,0 AS gap FROM known
    UNION ALL
    SELECT '?',s.number,g.slate,g.calendar_slot,g.id,2 FROM league_streak_games tracked
    JOIN season_schedule g ON g.id=tracked.game_id JOIN seasons s ON s.id=g.calendar_season_id
    WHERE ?='reaching' AND tracked.batting_complete=0 AND s.league_id=? AND g.phase=? ${scope}
      AND NOT EXISTS (SELECT 1 FROM league_game_streak_metrics m WHERE m.game_id=g.id
        AND m.season_id=s.id AND m.player_id=? AND m.metric='reaching')
      AND (? OR NOT EXISTS (SELECT 1 FROM league_game_metric_boundaries b WHERE b.league_id=s.league_id AND b.phase=g.phase
        AND (s.number,g.slate,g.calendar_slot,g.id)<=(b.season_number,b.slate,b.calendar_slot,b.game_id)))
    UNION ALL
    SELECT '?',s.number,g.slate,g.calendar_slot,g.id,1 FROM season_schedule g JOIN seasons s ON s.id=g.calendar_season_id
    WHERE s.league_id=? AND g.phase=? ${scope}
      AND CASE WHEN ? THEN NOT EXISTS (SELECT 1 FROM league_streak_games r WHERE r.game_id=g.id)
        ELSE NOT EXISTS (SELECT 1 FROM league_game_results r WHERE r.game_id=g.id) END
      ${
        historical
          ? `AND EXISTS (SELECT 1 FROM stats_player_totals p WHERE p.season_id=s.id AND p.phase=g.phase
        AND p.player_id=? AND p.team_id IN (g.home_team_id,g.away_team_id))`
          : ''
      }
      AND (? OR NOT EXISTS (SELECT 1 FROM league_game_metric_boundaries b WHERE b.league_id=s.league_id AND b.phase=g.phase
        AND (s.number,g.slate,g.calendar_slot,g.id)<=(b.season_number,b.slate,b.calendar_slot,b.game_id)))
      AND EXISTS (SELECT 1 FROM known k WHERE (k.number,k.slate,k.calendar_slot,k.id)>(s.number,g.slate,g.calendar_slot,g.id))
    ORDER BY number,slate,calendar_slot,id,gap DESC
  `,
    )
    .all(
      league,
      phase,
      player,
      metric,
      Number(historical),
      metric,
      league,
      phase,
      player,
      Number(historical),
      league,
      phase,
      Number(historical),
      ...(historical ? [player] : []),
      Number(historical),
    );
}
