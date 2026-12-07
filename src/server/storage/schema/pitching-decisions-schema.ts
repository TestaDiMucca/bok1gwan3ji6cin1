export const pitchingDecisionsSchema = `
  ALTER TABLE league_game_results ADD COLUMN pitching_decisions TEXT
    CHECK (pitching_decisions IS NULL OR json_valid(pitching_decisions));
  WITH starters_only AS (
    SELECT run.game_id, json_object(
      'winningPitcherId', run.inputs ->> CASE WHEN run.away_runs > run.home_runs
        THEN '$.fixture.away.startingPitcher.id' ELSE '$.fixture.home.startingPitcher.id' END,
      'losingPitcherId', run.inputs ->> CASE WHEN run.away_runs > run.home_runs
        THEN '$.fixture.home.startingPitcher.id' ELSE '$.fixture.away.startingPitcher.id' END,
      'holdPitcherIds', json('[]')
    ) AS decisions
    FROM league_game_runs run JOIN league_game_results result ON result.game_id = run.game_id
    WHERE run.away_runs <> run.home_runs AND result.forfeiting_side IS NULL
      AND run.inputs ->> '$.fixture.away.startingPitcher.id' IS NOT NULL
      AND run.inputs ->> '$.fixture.home.startingPitcher.id' IS NOT NULL
      AND (run.inputs ->> '$.engine' < 5 OR (
        json_array_length(result.box_score, '$.away.pitchingAppearances') = 1
        AND json_array_length(result.box_score, '$.home.pitchingAppearances') = 1
      ))
  )
  UPDATE league_game_results SET pitching_decisions = starters_only.decisions
  FROM starters_only WHERE league_game_results.game_id = starters_only.game_id;
`;
