import type { DatabaseSync } from 'node:sqlite';
import { clubPlayerHistories } from '#server/baseball/league/workload/history/player-history';

const recentGames = 3;

/** Pitch counts for each of the club's latest games, newest first. */
export function recentPitchingGames(
  database: DatabaseSync,
  club: string,
): ReadonlyMap<string, number>[] {
  const rows = database
    .prepare(
      `
    WITH recent AS (
      SELECT CASE WHEN g.home_team_id=? THEN 'home' ELSE 'away' END AS side, r.box_score, run.inputs,
        row_number() OVER (ORDER BY r.completed_at DESC, g.id DESC) AS n
      FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id JOIN league_game_runs run ON run.game_id=g.id
      WHERE g.home_team_id=? OR g.away_team_id=? ORDER BY r.completed_at DESC, g.id DESC LIMIT ${recentGames}
    ), appearances AS (
      SELECT n, a.value ->> '$.playerId' AS id, a.value ->> '$.pitches' AS pitches
      FROM recent r CROSS JOIN json_each(r.box_score, '$.' || r.side || '.pitchingAppearances') a
      UNION ALL
      SELECT n, inputs ->> ('$.fixture.' || side || '.startingPitcher.id'), box_score ->> ('$.' || side || '.pitching.pitches')
      FROM recent WHERE json_type(box_score, '$.' || side || '.pitchingAppearances') IS NULL
    )
    SELECT n, id, sum(pitches) AS pitches FROM appearances WHERE id IS NOT NULL GROUP BY n, id
  `,
    )
    .all(club, club, club) as { n: number; id: string; pitches: number }[];
  const games = Array.from({ length: recentGames }, () => new Map<string, number>());
  for (const { n, id, pitches } of rows) games[n - 1].set(id, pitches);
  for (const [id, history] of clubPlayerHistories(database, club))
    games.forEach((game, index) => {
      if (history[index]) game.set(id, history[index].pitches);
      else game.delete(id);
    });
  return games;
}

export function recentPitching(database: DatabaseSync, club: string): ReadonlyMap<string, number> {
  const pitches = new Map<string, number>();
  for (const game of recentPitchingGames(database, club))
    for (const [id, count] of game) pitches.set(id, (pitches.get(id) ?? 0) + count);
  for (const [id] of clubPlayerHistories(database, club)) pitches.set(id, pitches.get(id) ?? 0);
  return pitches;
}
