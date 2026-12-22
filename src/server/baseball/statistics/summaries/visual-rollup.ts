import type { DatabaseSync } from 'node:sqlite';
import { emptyVisualLine, mergeVisualLine } from './visual-merge.ts';
import type { VisualEvidence, VisualLine } from '#models/visual-stats';

// Version 1 uses five-degree angles and 25-foot depths with the neutral park projection.
const projectionVersion = 1;

export function rollupVisual(db: DatabaseSync, gameId: string, evidence?: VisualEvidence) {
  if (!db.isTransaction) throw new Error('Visual statistics require a transaction.');
  const row = db
    .prepare(
      `
    SELECT g.season_id,g.away_season_id,g.phase,g.home_team_id,g.away_team_id,r.counts_stats,
      h.competition_kind AS home_kind,a.competition_kind AS away_kind
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    JOIN seasons hs ON hs.id=g.season_id JOIN leagues h ON h.id=hs.league_id
    JOIN seasons ats ON ats.id=coalesce(g.away_season_id,g.season_id)
    JOIN leagues a ON a.id=ats.league_id WHERE r.game_id=?
  `,
    )
    .get(gameId);
  if (!row) return;
  if (
    !db
      .prepare('INSERT OR IGNORE INTO visual_stats_receipts VALUES(?,?)')
      .run(gameId, Number(Boolean(evidence))).changes
  )
    return;
  if (!evidence || !row.counts_stats) return;
  for (const side of ['away', 'home'] as const) {
    if (row[`${side}_kind`] !== 'ordinary') continue;
    const season = String(side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id);
    const team = String(row[`${side}_team_id`]);
    for (const [player, source] of Object.entries(evidence[side])) {
      const keys = [season, String(row.phase), team, player, projectionVersion];
      const previous = db
        .prepare(
          `SELECT line FROM visual_player_stats
        WHERE season_id=? AND phase=? AND team_id=? AND player_id=? AND version=?`,
        )
        .get(...keys);
      const line = previous ? (JSON.parse(String(previous.line)) as VisualLine) : emptyVisualLine();
      mergeVisualLine(line, source);
      db.prepare(
        `INSERT INTO visual_player_stats VALUES(?,?,?,?,?,?)
        ON CONFLICT(season_id,phase,team_id,player_id,version) DO UPDATE SET line=excluded.line`,
      ).run(...keys, JSON.stringify(line));
    }
  }
}
