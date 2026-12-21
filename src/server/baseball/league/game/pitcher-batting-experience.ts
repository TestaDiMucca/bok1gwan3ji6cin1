import type { DatabaseSync } from 'node:sqlite';

export function pitcherBattingExperience(database: DatabaseSync, clubId: string) {
  const rows = database
    .prepare(
      `
    WITH recent AS (
      SELECT CASE WHEN g.home_team_id=? THEN 'home' ELSE 'away' END AS side, r.box_score
      FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
      WHERE (g.home_team_id=? OR g.away_team_id=?) AND r.counts_stats=1
      ORDER BY r.completed_at DESC, g.id DESC LIMIT 30
    )
    SELECT b.key AS id, sum(b.value ->> '$.plateAppearances') AS appearances
    FROM recent CROSS JOIN json_each(box_score, '$.' || side || '.details.batting') b
    GROUP BY b.key
  `,
    )
    .all(clubId, clubId, clubId) as { id: string; appearances: number | null }[];
  return new Map(rows.map(({ id, appearances }) => [id, appearances ?? 0]));
}
