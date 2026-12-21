import type { DatabaseSync } from 'node:sqlite';
import type { PublicOffseasonTransaction } from '#models/offseason';
import { displayPlayerName } from '#server/baseball/players/display-name';

interface Filters {
  leagueId?: string;
  teamId?: string;
  playerId?: string;
  cursor?: { occurredAt: number; id: string };
}

function name(raw: unknown) {
  return displayPlayerName(JSON.parse(String(raw)) as Parameters<typeof displayPlayerName>[0]).name;
}

/** Read only committed public trade and waiver activity. */
export function tradeActivity(
  db: DatabaseSync,
  filters: Filters,
  limit: number,
): PublicOffseasonTransaction[] {
  const rows = db
    .prepare(
      `WITH events AS (
    SELECT 'activity/'||t.id AS id,t.id AS trade_id,'trade' AS kind,t.occurred_at AS at,
      coalesce((SELECT player_id FROM trade_legs WHERE trade_id=t.id AND player_id=? LIMIT 1),
        (SELECT player_id FROM trade_legs WHERE trade_id=t.id ORDER BY player_id LIMIT 1)) AS player_id,
      t.team_a AS team_a,t.team_b AS team_b,t.season_a AS season_a,t.season_b AS season_b
    FROM club_trades t
    UNION ALL
    SELECT 'activity/'||d.id,NULL,'designation',d.created_at,d.player_id,d.team_id,d.team_id,NULL,NULL
    FROM player_designations d
    UNION ALL
    SELECT 'activity/'||d.id||'/resolved',NULL,CASE d.resolution WHEN 'claimed' THEN 'claim' ELSE 'return' END,
      d.resolved_at,d.player_id,d.team_id,coalesce(d.claim_team_id,d.team_id),NULL,NULL
    FROM player_designations d WHERE d.resolution IN ('claimed','returned')
    UNION ALL
    SELECT 'activity/'||m.trade_id||'/assignment/'||m.player_id,NULL,'assignment',t.occurred_at,
      m.player_id,m.team_id,m.team_id,NULL,NULL
    FROM trade_roster_moves m JOIN club_trades t ON t.id=m.trade_id
  ) SELECT e.*,p.player,CASE WHEN e.kind='claim' THEN b.name ELSE a.name END AS team_name FROM events e JOIN players p ON p.id=e.player_id
    JOIN teams a ON a.id=e.team_a JOIN divisions da ON da.id=a.division_id
    JOIN teams b ON b.id=e.team_b JOIN divisions db ON db.id=b.division_id
    WHERE p.public_known=1 AND (? IS NULL OR da.league_id=? OR db.league_id=?)
    AND (? IS NULL OR e.team_a=? OR e.team_b=?)
    AND (? IS NULL OR e.player_id=? OR EXISTS(SELECT 1 FROM trade_legs l WHERE l.trade_id=e.trade_id AND l.player_id=?))
    AND (? IS NULL OR e.at<? OR (e.at=? AND e.id<?)) ORDER BY e.at DESC,e.id DESC LIMIT ?`,
    )
    .all(
      filters.playerId ?? null,
      filters.leagueId ?? null,
      filters.leagueId ?? null,
      filters.leagueId ?? null,
      filters.teamId ?? null,
      filters.teamId ?? null,
      filters.teamId ?? null,
      filters.playerId ?? null,
      filters.playerId ?? null,
      filters.playerId ?? null,
      filters.cursor?.occurredAt ?? null,
      filters.cursor?.occurredAt ?? null,
      filters.cursor?.occurredAt ?? null,
      filters.cursor?.id ?? null,
      limit,
    );
  return rows.map((row) => {
    const trade = row.trade_id
      ? db
          .prepare(
            `SELECT l.player_id,p.player,l.from_team_id,f.name AS from_name,
      l.to_team_id,t.name AS to_name FROM trade_legs l JOIN players p ON p.id=l.player_id
      JOIN teams f ON f.id=l.from_team_id JOIN teams t ON t.id=l.to_team_id
      WHERE l.trade_id=? AND p.public_known=1 ORDER BY l.from_team_id,l.player_id`,
          )
          .all(String(row.trade_id))
          .map((leg) => ({
            player: { id: String(leg.player_id), name: name(leg.player) },
            from: { id: String(leg.from_team_id), name: String(leg.from_name) },
            to: { id: String(leg.to_team_id), name: String(leg.to_name) },
          }))
      : undefined;
    return {
      id: String(row.id),
      player: { id: String(row.player_id), name: name(row.player) },
      team: {
        id: String(row.kind === 'claim' ? row.team_b : row.team_a),
        name: String(row.team_name),
      },
      kind: row.kind as PublicOffseasonTransaction['kind'],
      occurredAt: Number(row.at),
      ...(trade && { trade }),
    };
  });
}
