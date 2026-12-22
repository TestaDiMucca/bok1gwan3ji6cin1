import type { DatabaseSync } from 'node:sqlite';
import type { HitType, PlayerVisualStats, VisualLine, VisualScope } from '#models/visual-stats';
import { emptyVisualLine, mergeVisualLine } from '../summaries/visual-merge.ts';

export function readPlayerVisualStats(
  db: DatabaseSync,
  playerId: string,
): PlayerVisualStats | null {
  if (!db.prepare('SELECT 1 FROM players WHERE id=? AND public_known=1').get(playerId)) return null;
  const rows = db
    .prepare(
      `SELECT v.season_id,v.phase,v.line,s.number,s.display_name,l.name AS league
    FROM visual_player_stats v JOIN seasons s ON s.id=v.season_id
    JOIN leagues l ON l.id=s.league_id WHERE v.player_id=? AND l.competition_kind='ordinary'
    AND v.version=1 ORDER BY s.number DESC,s.league_id,v.phase,v.team_id`,
    )
    .all(playerId);
  const scopes = new Map<string, VisualScope>();
  for (const row of rows) {
    const key = JSON.stringify([row.season_id, row.phase]);
    const scope = scopes.get(key) ?? {
      seasonId: String(row.season_id),
      season: String(row.display_name ?? `Season ${row.number}`),
      league: String(row.league),
      phase: row.phase as VisualScope['phase'],
      line: emptyVisualLine(),
      totalHits: {},
    };
    mergeVisualLine(scope.line, JSON.parse(String(row.line)) as VisualLine);
    scopes.set(key, scope);
  }
  const totals = db
    .prepare(
      `SELECT t.season_id,t.phase,t.batting FROM stats_player_totals t
    WHERE t.player_id=?`,
    )
    .all(playerId);
  for (const row of totals) {
    const scope = scopes.get(JSON.stringify([row.season_id, row.phase]));
    if (!scope) continue;
    const b = JSON.parse(String(row.batting)) as Record<string, number | undefined>;
    if (b.h == null || b.doubles == null || b.triples == null || b.hr == null) continue;
    const counts: Record<HitType, number> = {
      single: b.h - b.doubles - b.triples - b.hr,
      double: b.doubles,
      triple: b.triples,
      homeRun: b.hr,
    };
    for (const kind of Object.keys(counts) as HitType[])
      scope.totalHits[kind] = (scope.totalHits[kind] ?? 0) + counts[kind];
  }
  return { scopes: [...scopes.values()] };
}
