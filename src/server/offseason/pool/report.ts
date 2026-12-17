import type { DatabaseSync } from 'node:sqlite';
import type { MarketReport } from '#models/offseason';

export type MarketActivity =
  'generated' | 'signing' | 'renewal' | 'release' | 'retired' | 'closure' | 'farm-cleanup';

export function recordMarketActivity(
  db: DatabaseSync,
  seasonId: string,
  key: string,
  kind: MarketActivity,
  count = 1,
) {
  if (count > 0)
    db.prepare(
      `INSERT OR IGNORE INTO market_activity(season_id,operation_key,kind,count)
    VALUES(?,?,?,?)`,
    ).run(seasonId, key, kind, count);
}

/** Resolve the most recent completed season before the next schedule is published. */
export function recordClubMarketActivity(
  db: DatabaseSync,
  teamId: string,
  key: string,
  kind: MarketActivity,
) {
  const season = db
    .prepare(
      `SELECT s.id FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id
    JOIN season_playoffs p ON p.season_id=s.id AND p.champion_team_id IS NOT NULL
    WHERE sc.team_id=? AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id
      AND n.number>s.number AND n.schedule_published=1) ORDER BY s.number DESC LIMIT 1`,
    )
    .get(teamId);
  if (season) recordMarketActivity(db, String(season.id), key, kind);
}

/** Return aggregate counts only. Private identities and contract terms stay in storage. */
export function readMarketReports(db: DatabaseSync, leagueId: string): MarketReport[] {
  return db
    .prepare(
      `SELECT s.id AS seasonId,s.number AS season,
    coalesce(sum(CASE WHEN a.kind='generated' THEN a.count ELSE 0 END),0) AS generated,
    coalesce(sum(CASE WHEN a.kind='signing' THEN a.count ELSE 0 END),0) AS signings,
    coalesce(sum(CASE WHEN a.kind='renewal' THEN a.count ELSE 0 END),0) AS renewals,
    coalesce(sum(CASE WHEN a.kind='release' THEN a.count ELSE 0 END),0) AS releases,
    coalesce(sum(CASE WHEN a.kind='retired' THEN a.count ELSE 0 END),0) AS retired,
    coalesce(sum(CASE WHEN a.kind='closure' THEN a.count ELSE 0 END),0) AS closures,
    coalesce(sum(CASE WHEN a.kind='farm-cleanup' THEN a.count ELSE 0 END),0) AS farmCleanups
    FROM seasons s LEFT JOIN market_activity a ON a.season_id=s.id WHERE s.league_id=?
    AND (a.season_id IS NOT NULL OR EXISTS(SELECT 1 FROM market_pool_runs r WHERE r.season_id=s.id))
    GROUP BY s.id,s.number ORDER BY s.number DESC`,
    )
    .all(leagueId) as unknown as MarketReport[];
}
