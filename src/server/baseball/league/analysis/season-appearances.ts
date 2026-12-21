import type { DatabaseSync } from 'node:sqlite';
import type { SubjectForm } from '#models/differentiation';

/** Seed an existing season once when the first review is created after feature adoption. */
export function readSeasonAppearanceForms(
  db: DatabaseSync,
  clubId: string,
  seasonId: string,
): Readonly<Record<string, SubjectForm>> {
  const rows = db
    .prepare(
      `WITH games AS (
    SELECT g.id,run.inputs,run.snapshot,
      CASE WHEN g.home_team_id=$club THEN 'home' ELSE 'away' END AS side,
      r.box_score
    FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
    JOIN league_game_runs run ON run.game_id=g.id
    WHERE ((g.home_team_id=$club AND g.season_id=$season)
      OR (g.away_team_id=$club AND coalesce(g.away_season_id,g.season_id)=$season))
      AND coalesce(run.inputs ->> '$.pregameForfeit.stage',run.snapshot ->> '$.result.forfeit.stage','') <> 'pregame'
  ), played AS (
    SELECT id,inputs -> ('$.fixture.'||side) AS team,box_score -> ('$.'||side) AS box
    FROM games WHERE coalesce(box_score ->> '$.away.pitching.pitches',0)+coalesce(box_score ->> '$.home.pitching.pitches',0)>0
      OR coalesce(json_array_length(snapshot,'$.result.plays'),0)>0
  ), appearances AS (
    SELECT g.id,p.value ->> '$.id' AS playerId FROM played g,json_each(g.team,'$.lineup') p
    UNION
    SELECT g.id,p.value ->> '$.playerId' FROM played g,json_each(g.box,'$.battingOrder') p
    UNION
    SELECT g.id,p.value ->> '$.playerId' FROM played g,json_each(g.box,'$.batting') p
      WHERE coalesce(p.value ->> '$.atBats',0)+coalesce(p.value ->> '$.walks',0)>0
    UNION
    SELECT g.id,p.value ->> '$.playerId' FROM played g,json_each(g.box,'$.fielding') p WHERE p.value ->> '$.outs'>0
    UNION
    SELECT g.id,p.value ->> '$.playerId' FROM played g,json_each(g.box,'$.pitchingAppearances') p WHERE p.value ->> '$.pitches'>0
    UNION
    SELECT g.id,g.team ->> '$.startingPitcher.id' FROM played g
      WHERE json_type(g.box,'$.pitchingAppearances') IS NULL AND g.box ->> '$.pitching.pitches'>0
  ) SELECT playerId,count(*) AS appearances FROM appearances WHERE playerId IS NOT NULL GROUP BY playerId`,
    )
    .all({ $club: clubId, $season: seasonId }) as unknown as {
    playerId: string;
    appearances: number;
  }[];
  return Object.fromEntries(
    rows.map(({ playerId, appearances }) => [
      playerId,
      { appearances, cooldown: 0, modifiers: [] },
    ]),
  );
}
