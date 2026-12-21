export const coachingSchema = `
  CREATE TABLE coaches (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, portrait TEXT NOT NULL CHECK(json_valid(portrait)),
    age_lines INTEGER NOT NULL CHECK(age_lines IN (1,2)), age INTEGER NOT NULL CHECK(age BETWEEN 18 AND 120),
    last_year INTEGER NOT NULL, retired INTEGER NOT NULL DEFAULT 0 CHECK(retired IN (0,1)),
    retirement_pending INTEGER NOT NULL DEFAULT 0 CHECK(retirement_pending IN (0,1)),
    source_player_id TEXT UNIQUE REFERENCES players(id) ON DELETE SET NULL, revision INTEGER NOT NULL DEFAULT 0,
    qualifications TEXT NOT NULL CHECK(json_valid(qualifications)),
    strengths TEXT NOT NULL CHECK(json_valid(strengths)), traits TEXT NOT NULL CHECK(json_valid(traits)),
    evidence TEXT NOT NULL CHECK(json_valid(evidence))
  ) STRICT;
  CREATE TABLE coach_assignments (
    id INTEGER PRIMARY KEY, season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('bench','batting','pitching')),
    coach_id TEXT NOT NULL REFERENCES coaches(id), started_at INTEGER NOT NULL, ended_at INTEGER,
    FOREIGN KEY(season_id,team_id) REFERENCES season_clubs(season_id,team_id)
  ) STRICT;
  CREATE UNIQUE INDEX coach_slot_active ON coach_assignments(season_id,team_id,role) WHERE ended_at IS NULL;
  CREATE UNIQUE INDEX coach_person_active ON coach_assignments(coach_id) WHERE ended_at IS NULL;
  CREATE TABLE coach_game_credits (
    game_id TEXT NOT NULL REFERENCES league_game_results(game_id) ON DELETE CASCADE,
    side TEXT NOT NULL CHECK(side IN ('away','home')), coach_id TEXT NOT NULL REFERENCES coaches(id),
    moves TEXT NOT NULL CHECK(json_valid(moves)), PRIMARY KEY(game_id,side)
  ) STRICT;
  CREATE TABLE career_links_new (
    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    career TEXT NOT NULL CHECK(career IN ('civic','manager','coach','retired')),
    evidence TEXT NOT NULL CHECK(json_valid(evidence))
  ) STRICT;
  INSERT INTO career_links_new SELECT * FROM player_career_links;
  DROP TABLE player_career_links;
  ALTER TABLE career_links_new RENAME TO player_career_links;
  CREATE TABLE world_honor_clock (
    id INTEGER PRIMARY KEY CHECK(id=1), zone TEXT NOT NULL, activated_at INTEGER NOT NULL,
    window_start INTEGER NOT NULL, next_cutoff INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE world_honor_games (
    game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE,
    completed_at INTEGER NOT NULL, evidence TEXT NOT NULL CHECK(json_valid(evidence))
  ) STRICT;
  CREATE INDEX world_honor_games_by_time ON world_honor_games(completed_at);
  CREATE TABLE world_honor_windows (
    cutoff INTEGER PRIMARY KEY, start_at INTEGER NOT NULL, policy TEXT NOT NULL,
    results TEXT NOT NULL CHECK(json_valid(results)), election TEXT NOT NULL CHECK(json_valid(election))
  ) STRICT;
  CREATE TABLE world_honors (
    cutoff INTEGER NOT NULL REFERENCES world_honor_windows(cutoff), scope TEXT NOT NULL,
    category TEXT NOT NULL, player_id TEXT NOT NULL REFERENCES players(id),
    evidence TEXT NOT NULL CHECK(json_valid(evidence)), PRIMARY KEY(cutoff,scope,category)
  ) STRICT;
  CREATE TABLE hall_inductions (
    player_id TEXT PRIMARY KEY REFERENCES players(id), cutoff INTEGER NOT NULL REFERENCES world_honor_windows(cutoff),
    evidence TEXT NOT NULL CHECK(json_valid(evidence))
  ) STRICT;
  CREATE TABLE honor_retirements (
    id INTEGER PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    recorded_at INTEGER NOT NULL, retired INTEGER NOT NULL CHECK(retired IN (0,1))
  ) STRICT;
  CREATE INDEX honor_retirement_history ON honor_retirements(player_id,recorded_at DESC,id DESC);
  INSERT INTO honor_retirements(player_id,recorded_at,retired)
    SELECT id,cast(unixepoch('subsec')*1000 AS INTEGER),1 FROM players WHERE retired=1;
  CREATE TRIGGER honor_player_retired AFTER UPDATE OF retired ON players
    WHEN OLD.retired<>NEW.retired BEGIN
    INSERT INTO honor_retirements(player_id,recorded_at,retired)
      VALUES(NEW.id,cast(unixepoch('subsec')*1000 AS INTEGER),NEW.retired);
  END;
  CREATE TRIGGER honor_player_insert_retired AFTER INSERT ON players WHEN NEW.retired=1 BEGIN
    INSERT INTO honor_retirements(player_id,recorded_at,retired)
      VALUES(NEW.id,cast(unixepoch('subsec')*1000 AS INTEGER),1);
  END;
  CREATE TABLE honor_scouting_reports (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE, player_id TEXT NOT NULL,
    recorded_at INTEGER NOT NULL, percentile REAL NOT NULL,
    PRIMARY KEY(season_id,player_id,recorded_at)
  ) STRICT;
  INSERT INTO honor_scouting_reports
    SELECT e.season_id,e.player_id,cast(unixepoch('subsec')*1000 AS INTEGER),json_extract(public_report,'$.total.percentile')
    FROM scouting_evaluations e JOIN award_runs a ON a.season_id=e.season_id
    WHERE a.status='complete' AND json_extract(public_report,'$.total.status')='ready';
  CREATE TRIGGER honor_scouting_insert AFTER INSERT ON scouting_evaluations
    WHEN json_extract(NEW.public_report,'$.total.status')='ready'
      AND EXISTS(SELECT 1 FROM award_runs WHERE season_id=NEW.season_id AND status='complete') BEGIN
    INSERT OR REPLACE INTO honor_scouting_reports VALUES(NEW.season_id,NEW.player_id,
      cast(unixepoch('subsec')*1000 AS INTEGER),json_extract(NEW.public_report,'$.total.percentile'));
  END;
  CREATE TRIGGER honor_scouting_update AFTER UPDATE OF public_report ON scouting_evaluations
    WHEN json_extract(NEW.public_report,'$.total.status')='ready'
      AND EXISTS(SELECT 1 FROM award_runs WHERE season_id=NEW.season_id AND status='complete') BEGIN
    INSERT OR REPLACE INTO honor_scouting_reports VALUES(NEW.season_id,NEW.player_id,
      cast(unixepoch('subsec')*1000 AS INTEGER),json_extract(NEW.public_report,'$.total.percentile'));
  END;
  CREATE TABLE honor_season_completions (
    season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE, recorded_at INTEGER NOT NULL
  ) STRICT;
  INSERT INTO honor_season_completions SELECT season_id,CASE WHEN cutoff>0 THEN cutoff ELSE cast(unixepoch('subsec')*1000 AS INTEGER) END
    FROM award_runs WHERE status='complete';
  CREATE TRIGGER honor_season_complete AFTER UPDATE OF status ON award_runs WHEN NEW.status='complete' BEGIN
    INSERT INTO honor_season_completions VALUES(NEW.season_id,cast(unixepoch('subsec')*1000 AS INTEGER)) ON CONFLICT DO NOTHING;
    INSERT OR REPLACE INTO honor_scouting_reports
      SELECT season_id,player_id,cast(unixepoch('subsec')*1000 AS INTEGER),json_extract(public_report,'$.total.percentile')
      FROM scouting_evaluations WHERE season_id=NEW.season_id AND json_extract(public_report,'$.total.status')='ready';
  END;
`;
