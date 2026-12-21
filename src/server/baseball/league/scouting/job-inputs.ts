import type { DatabaseSync } from 'node:sqlite';
import type { SkillOverrides } from '#server/baseball/players/time/projection';
import type { ScoutingInputSnapshot } from './season-inputs.ts';
import type { ScoutingGame } from './period.ts';

/** Freeze mutable profiles for the same participants that the scouting evaluator uses. */
export function captureScoutingInputs(
  db: DatabaseSync,
  seasonId: string,
  games: readonly ScoutingGame[],
): ScoutingInputSnapshot {
  const gameIds = games
    .filter((game) => game.completedAt !== null && game.countsStats === 1)
    .map(({ id }) => id);
  const rosterIds = db
    .prepare(
      `
    SELECT p.id FROM club_roster p JOIN teams t ON t.id=p.team_id
    JOIN divisions d ON d.id=t.division_id JOIN seasons s ON s.league_id=d.league_id
    WHERE s.id=? AND p.retired=0
  `,
    )
    .all(seasonId)
    .map(({ id }) => String(id));
  // Match addGame/addClub, including zero-action lines and legacy starter-only boxes.
  const profiles = db
    .prepare(
      `
    WITH sides AS (
      SELECT r.box_score,run.inputs,'home' AS side FROM scheduled_games g
      JOIN league_game_results r ON r.game_id=g.id JOIN league_game_runs run ON run.game_id=g.id
      WHERE g.season_id=? AND g.phase='regular' AND g.id IN (SELECT value FROM json_each(?))
      UNION ALL
      SELECT r.box_score,run.inputs,'away' AS side FROM scheduled_games g
      JOIN league_game_results r ON r.game_id=g.id JOIN league_game_runs run ON run.game_id=g.id
      WHERE coalesce(g.away_season_id,g.season_id)=? AND g.phase='regular'
        AND g.id IN (SELECT value FROM json_each(?))
    ), participants AS (
      SELECT json_extract(line.value,'$.playerId') AS id FROM sides,json_each(box_score,'$.'||side||'.batting') line
      UNION
      SELECT json_extract(line.value,'$.playerId') FROM sides,json_each(box_score,'$.'||side||'.fielding') line
      UNION
      SELECT json_extract(line.value,'$.playerId') FROM sides,json_each(box_score,'$.'||side||'.pitchingAppearances') line
        WHERE json_type(box_score,'$.'||side||'.pitchingAppearances')='array'
      UNION
      SELECT json_extract(inputs,'$.fixture.'||side||'.startingPitcher.id') FROM sides
        WHERE coalesce(json_type(box_score,'$.'||side||'.pitchingAppearances'),'null')='null'
    )
    SELECT p.id,p.player,coalesce(r.readiness,0) AS readiness,t.overrides
    FROM players p LEFT JOIN player_readiness r ON r.player_id=p.id
    LEFT JOIN player_time t ON t.player_id=p.id
    WHERE p.id IN (SELECT id FROM participants) OR p.id IN (SELECT value FROM json_each(?))
  `,
    )
    .all(
      seasonId,
      JSON.stringify(gameIds),
      seasonId,
      JSON.stringify(gameIds),
      JSON.stringify(rosterIds),
    )
    .map((row) => ({
      id: String(row.id),
      player: JSON.parse(String(row.player)) as ScoutingInputSnapshot['profiles'][number]['player'],
      readiness: Number(row.readiness),
      overrides: JSON.parse(String(row.overrides ?? '{}')) as SkillOverrides,
    }));
  return { gameIds, rosterIds, profiles };
}
