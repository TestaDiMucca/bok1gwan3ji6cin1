import type { DatabaseSync } from 'node:sqlite';
import type { LeagueClass } from '#models/league/classification';

export function isSecondChanceEligible(
  player: { quirks?: readonly { key: string; strength?: number }[] },
  lowerClassExperience: boolean,
) {
  return (
    lowerClassExperience ||
    Boolean(player.quirks?.some(({ key, strength }) => key === 'journeyman' && (strength ?? 0) > 0))
  );
}

/** Freeze known lower-class assignments and recorded appearances for a bounded shortlist. */
export function readLowerClassExperience(
  db: DatabaseSync,
  ids: readonly string[],
  destination: LeagueClass,
): Record<string, boolean> {
  if (ids.length > 256 || new Set(ids).size !== ids.length)
    throw new Error('Invalid experience shortlist.');
  const rank = { sun: 0, earth: 1, moon: 2 };
  const rows = db
    .prepare(
      `SELECT value AS id,EXISTS(
    SELECT 1 FROM player_memberships m JOIN teams t ON t.id=m.team_id
    JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
    WHERE m.player_id=value AND m.ended_at IS NULL
      AND CASE l.classification WHEN 'sun' THEN 0 WHEN 'earth' THEN 1 ELSE 2 END > $rank
    UNION ALL
    SELECT 1 FROM stats_player_totals p JOIN seasons s ON s.id=p.season_id
    JOIN leagues l ON l.id=s.league_id
    WHERE p.player_id=value AND l.competition_kind IN ('ordinary','farm')
      AND CASE s.classification WHEN 'sun' THEN 0 WHEN 'earth' THEN 1 ELSE 2 END > $rank
      AND (json_extract(p.batting,'$.g')>0 OR json_extract(p.pitching,'$.g')>0)
  ) AS known FROM json_each($ids)`,
    )
    .all({ $ids: JSON.stringify(ids), $rank: rank[destination] });
  return Object.fromEntries(rows.map(({ id, known }) => [String(id), Boolean(known)]));
}
