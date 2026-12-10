import type { DatabaseSync } from 'node:sqlite';
import { clubPlayerHistories } from '#server/league/workload/history/player-history';

export function recentPitching(database: DatabaseSync, club: string): ReadonlyMap<string, number> {
  const rows = database
    .prepare(
      `
    WITH recent AS (
      SELECT CASE WHEN g.home_team_id=? THEN 'home' ELSE 'away' END AS side, r.box_score, run.inputs
      FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id JOIN league_game_runs run ON run.game_id=g.id
      WHERE g.home_team_id=? OR g.away_team_id=? ORDER BY r.completed_at DESC, g.id DESC LIMIT 3
    ), appearances AS (
      SELECT a.value ->> '$.playerId' AS id, a.value ->> '$.pitches' AS pitches
      FROM recent r CROSS JOIN json_each(r.box_score, '$.' || r.side || '.pitchingAppearances') a
      UNION ALL
      SELECT inputs ->> ('$.fixture.' || side || '.startingPitcher.id'), box_score ->> ('$.' || side || '.pitching.pitches')
      FROM recent WHERE json_type(box_score, '$.' || side || '.pitchingAppearances') IS NULL
    )
    SELECT id, sum(pitches) AS pitches FROM appearances WHERE id IS NOT NULL GROUP BY id
  `,
    )
    .all(club, club, club) as { id: string; pitches: number }[];
  const pitches = new Map(rows.map(({ id, pitches }) => [id, pitches]));
  for (const [id, history] of clubPlayerHistories(database, club))
    pitches.set(
      id,
      history.slice(0, 3).reduce((sum, game) => sum + game.pitches, 0),
    );
  return pitches;
}
