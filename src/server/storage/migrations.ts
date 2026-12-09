import {
  clubUniformSchema,
  seasonBrandingSchema,
} from '#server/storage/schema/season-branding-schema';
import { pitchingDecisionsSchema } from '#server/storage/schema/pitching-decisions-schema';
import { addArtworkMetadata, artworkSchema } from '#server/storage/schema/artwork-schema';
import { relocateWorldCities } from '#server/storage/world/relocate-world-cities';
import type { DatabaseSync } from 'node:sqlite';
import { allowEngineFour } from '#server/storage/schema/allow-engine-four';
import { substitutionSchema } from '#server/storage/schema/substitution-schema';
import { adminSchema, leaguePlaybackSchema } from '#server/storage/schema/admin-schema';
import { emergencySchema } from '#server/storage/schema/emergency-schema';
import { managementSchema } from '#server/storage/schema/management-schema';
import { backfillWorld } from '#server/storage/world/backfill-world';
import { backfillReserves } from '#server/seeding/players/store-roster';
import { generateSeasonName } from '#server/league/season-label';

export const migrations = [
  `
    CREATE TABLE leagues (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    ) STRICT;

    CREATE TABLE divisions (
      id TEXT PRIMARY KEY,
      league_id TEXT NOT NULL REFERENCES leagues(id),
      name TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      UNIQUE (league_id, ordinal)
    ) STRICT;

    CREATE TABLE teams (
      id TEXT PRIMARY KEY,
      division_id TEXT NOT NULL REFERENCES divisions(id),
      ordinal INTEGER NOT NULL,
      name TEXT NOT NULL,
      location TEXT NOT NULL,
      abbreviation TEXT NOT NULL UNIQUE,
      park TEXT NOT NULL,
      style TEXT NOT NULL CHECK (style IN ('balanced', 'contact', 'power', 'groundBall', 'strikeout')),
      UNIQUE (division_id, ordinal)
    ) STRICT;

    CREATE TABLE roster_players (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id),
      role TEXT NOT NULL CHECK (role IN ('batter', 'pitcher')),
      slot INTEGER NOT NULL CHECK (slot > 0),
      player TEXT NOT NULL CHECK (json_valid(player)),
      UNIQUE (team_id, role, slot)
    ) STRICT;

    CREATE TABLE seasons (
      id TEXT PRIMARY KEY,
      league_id TEXT NOT NULL REFERENCES leagues(id),
      number INTEGER NOT NULL CHECK (number > 0),
      seed INTEGER NOT NULL CHECK (seed BETWEEN 0 AND 4294967295),
      preset TEXT NOT NULL CHECK (preset IN ('full', 'short')),
      rules TEXT NOT NULL CHECK (json_valid(rules)),
      tuning_profile TEXT NOT NULL,
      schedule_published INTEGER NOT NULL DEFAULT 0 CHECK (schedule_published IN (0, 1)),
      UNIQUE (league_id, number)
    ) STRICT;
  `,
  `
    CREATE TABLE scheduled_games (
      id TEXT PRIMARY KEY,
      season_id TEXT NOT NULL REFERENCES seasons(id),
      slate INTEGER NOT NULL CHECK (slate > 0),
      slot INTEGER NOT NULL CHECK (slot > 0),
      away_team_id TEXT NOT NULL REFERENCES teams(id),
      home_team_id TEXT NOT NULL REFERENCES teams(id),
      CHECK (away_team_id <> home_team_id),
      UNIQUE (season_id, slate, slot)
    ) STRICT;
    CREATE INDEX scheduled_games_away_idx ON scheduled_games (season_id, away_team_id, slate);
    CREATE INDEX scheduled_games_home_idx ON scheduled_games (season_id, home_team_id, slate);
  `,
  backfillReserves,
  `
    CREATE TABLE league_clock (
      season_id TEXT PRIMARY KEY REFERENCES seasons(id),
      slate INTEGER NOT NULL CHECK (slate >= 1),
      resume_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE league_game_runs (
      game_id TEXT PRIMARY KEY REFERENCES scheduled_games(id),
      inputs TEXT NOT NULL CHECK (json_valid(inputs)),
      snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
      cursor INTEGER NOT NULL CHECK (cursor >= 0),
      status TEXT NOT NULL CHECK (status IN ('live', 'final')),
      inning INTEGER NOT NULL,
      batting TEXT NOT NULL CHECK (batting IN ('away', 'home')),
      away_runs INTEGER NOT NULL,
      home_runs INTEGER NOT NULL,
      away_hits INTEGER NOT NULL,
      home_hits INTEGER NOT NULL,
      away_errors INTEGER NOT NULL,
      home_errors INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE league_game_events (
      game_id TEXT NOT NULL REFERENCES league_game_runs(game_id),
      sequence INTEGER NOT NULL CHECK (sequence >= 1),
      event TEXT NOT NULL CHECK (json_valid(event)),
      PRIMARY KEY (game_id, sequence)
    ) STRICT;
    CREATE TABLE league_game_results (
      game_id TEXT PRIMARY KEY REFERENCES league_game_runs(game_id),
      completed_at INTEGER NOT NULL,
      box_score TEXT NOT NULL CHECK (json_valid(box_score)),
      home_runs_by_batter TEXT NOT NULL CHECK (json_valid(home_runs_by_batter))
    ) STRICT;
  `,
  addScheduleLineScores,
  `
    ALTER TABLE scheduled_games ADD COLUMN phase TEXT NOT NULL DEFAULT 'regular' CHECK (phase IN ('regular', 'postseason'));
    ALTER TABLE league_game_results ADD COLUMN detail_retained INTEGER NOT NULL DEFAULT 1 CHECK (detail_retained IN (0, 1));
    CREATE INDEX game_results_completion ON league_game_results (completed_at DESC);
    CREATE VIEW regular_team_records AS
      WITH sides AS (
        SELECT season_id AS seasonId, away_team_id AS teamId, run.away_runs AS scored, run.home_runs AS allowed
        FROM scheduled_games g JOIN league_game_results r ON r.game_id = g.id
        JOIN league_game_runs run ON run.game_id = g.id WHERE g.phase = 'regular'
        UNION ALL
        SELECT season_id, home_team_id, run.home_runs, run.away_runs
        FROM scheduled_games g JOIN league_game_results r ON r.game_id = g.id
        JOIN league_game_runs run ON run.game_id = g.id WHERE g.phase = 'regular'
      )
      SELECT seasonId, teamId, sum(scored > allowed) AS wins, sum(scored < allowed) AS losses,
             sum(scored) AS runsFor, sum(allowed) AS runsAgainst
      FROM sides GROUP BY seasonId, teamId;
  `,
  `
    CREATE TABLE season_playoffs (
      season_id TEXT PRIMARY KEY REFERENCES seasons(id),
      seeds TEXT NOT NULL CHECK (json_valid(seeds)),
      champion_team_id TEXT REFERENCES teams(id)
    ) STRICT;
    ALTER TABLE scheduled_games ADD COLUMN playoff_series TEXT CHECK (playoff_series IN ('semifinal-1', 'semifinal-2', 'final'));
    ALTER TABLE scheduled_games ADD COLUMN playoff_game INTEGER CHECK (playoff_game > 0);
    CREATE UNIQUE INDEX scheduled_playoff_game_idx ON scheduled_games (season_id, playoff_series, playoff_game)
      WHERE playoff_series IS NOT NULL;
  `,
  `
    ALTER TABLE leagues ADD COLUMN accent TEXT NOT NULL DEFAULT 'forest' CHECK (accent IN ('forest', 'coast'));
    ALTER TABLE teams ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'America/New_York';
    ALTER TABLE seasons ADD COLUMN engine INTEGER NOT NULL DEFAULT 1 CHECK (engine IN (1, 2));
    ALTER TABLE seasons ADD COLUMN scheduling_mode TEXT NOT NULL DEFAULT 'constant'
      CHECK (scheduling_mode IN ('constant', 'real-time', 'monthly'));
    ALTER TABLE seasons ADD COLUMN opening_date TEXT;
    ALTER TABLE seasons ADD COLUMN calendar_time_zone TEXT NOT NULL DEFAULT 'UTC';
    ALTER TABLE seasons ADD COLUMN partner_season_id TEXT REFERENCES seasons(id);

    ALTER TABLE scheduled_games ADD COLUMN scheduled_at INTEGER;
    ALTER TABLE scheduled_games ADD COLUMN home_time_zone TEXT;
    ALTER TABLE scheduled_games ADD COLUMN away_season_id TEXT REFERENCES seasons(id);
    ALTER TABLE scheduled_games ADD COLUMN away_slot INTEGER CHECK (away_slot > 0);
    CREATE UNIQUE INDEX shared_away_calendar_idx ON scheduled_games (away_season_id, slate, away_slot) WHERE away_season_id IS NOT NULL;

    CREATE VIEW season_schedule AS
      SELECT g.*, g.season_id AS calendar_season_id, g.slot AS calendar_slot FROM scheduled_games g
      UNION ALL
      SELECT g.*, g.away_season_id, g.away_slot FROM scheduled_games g WHERE g.away_season_id IS NOT NULL;

    DROP VIEW regular_team_records;
    CREATE VIEW regular_team_records AS
      WITH sides AS (
        SELECT coalesce(g.away_season_id, g.season_id) AS seasonId, g.away_team_id AS teamId,
               run.away_runs AS scored, run.home_runs AS allowed
        FROM scheduled_games g JOIN league_game_results r ON r.game_id = g.id
        JOIN league_game_runs run ON run.game_id = g.id WHERE g.phase = 'regular'
        UNION ALL
        SELECT g.season_id, g.home_team_id, run.home_runs, run.away_runs
        FROM scheduled_games g JOIN league_game_results r ON r.game_id = g.id
        JOIN league_game_runs run ON run.game_id = g.id WHERE g.phase = 'regular'
      )
      SELECT seasonId, teamId, sum(scored > allowed) AS wins, sum(scored < allowed) AS losses,
             sum(scored) AS runsFor, sum(allowed) AS runsAgainst
      FROM sides GROUP BY seasonId, teamId;
  `,
  `
    ALTER TABLE seasons RENAME COLUMN engine TO legacy_engine;
    ALTER TABLE seasons ADD COLUMN engine INTEGER NOT NULL DEFAULT 1 CHECK (engine IN (1, 2, 3));
    UPDATE seasons SET engine = legacy_engine;
    ALTER TABLE seasons DROP COLUMN legacy_engine;
    ALTER TABLE seasons ADD COLUMN scorer_version INTEGER NOT NULL DEFAULT 1 CHECK (scorer_version IN (1, 2));
  `,
  allowEngineFour,
  managementSchema,
  backfillWorld,
  `
    CREATE TABLE unsigned_players (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('batter', 'pitcher')),
      player TEXT NOT NULL CHECK (json_valid(player)),
      revision INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    ALTER TABLE seasons ADD COLUMN published_at INTEGER;
    ALTER TABLE seasons ADD COLUMN started_at INTEGER;
    UPDATE seasons SET published_at = (
      SELECT min(r.completed_at) FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
      WHERE g.season_id=seasons.id AND r.completed_at>0
    ) WHERE scheduling_mode='constant';
  `,
  relocateWorldCities,
  substitutionSchema,
  adminSchema,
  emergencySchema,
  `
    ALTER TABLE unsigned_players ADD COLUMN league_id TEXT REFERENCES leagues(id) ON DELETE SET NULL;
    CREATE INDEX unsigned_players_by_league ON unsigned_players(league_id);
  `,
  backfillSeasonNames,
  artworkSchema,
  addArtworkMetadata,
  'ALTER TABLE seasons ADD COLUMN playback_paused INTEGER NOT NULL DEFAULT 0 CHECK(playback_paused IN (0,1))',
  pitchingDecisionsSchema,
  seasonBrandingSchema,
  leaguePlaybackSchema,
  clubUniformSchema,
] as const;

function backfillSeasonNames(database: DatabaseSync): void {
  database.exec(
    'ALTER TABLE seasons ADD COLUMN display_name TEXT; ALTER TABLE seasons ADD COLUMN abbreviation TEXT;',
  );
  const update = database.prepare('UPDATE seasons SET display_name=?, abbreviation=? WHERE id=?');
  for (const { id, seed } of database.prepare('SELECT id,seed FROM seasons').all()) {
    const { name, abbreviation } = generateSeasonName(String(id), Number(seed));
    update.run(name, abbreviation, id);
  }
}

function addScheduleLineScores(database: DatabaseSync): void {
  // Early slate-runner databases were already at version 4 before the completion timestamp was added.
  const resultColumns = database.prepare('PRAGMA table_info(league_game_results)').all();
  if (!resultColumns.some(({ name }) => name === 'completed_at')) {
    database.exec(
      'ALTER TABLE league_game_results ADD COLUMN completed_at INTEGER NOT NULL DEFAULT 0',
    );
  }
  database.exec(`
    ALTER TABLE league_game_runs ADD COLUMN away_innings TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(away_innings));
    ALTER TABLE league_game_runs ADD COLUMN home_innings TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(home_innings));
    UPDATE league_game_runs SET
      away_innings = coalesce(json_extract(snapshot, '$.lineScore.away.innings'), json_extract(snapshot, '$.result.away.innings'), '[]'),
      home_innings = coalesce(json_extract(snapshot, '$.lineScore.home.innings'), json_extract(snapshot, '$.result.home.innings'), '[]');
  `);
}
