import { visualStatsSchema } from './schema/visual-stats-schema.ts';
import {
  publicStatsSchema,
  repairParkPlayerTeamScope,
  repairPublicStatsSchema,
} from '#server/infrastructure/storage/schema/public-stats-schema';
import { umpireSchema } from '#server/infrastructure/storage/schema/umpire-schema';
import { parkLayoutSchema } from '#server/infrastructure/storage/schema/park-layout-schema';
import { parkGroundRulesSchema } from '#server/infrastructure/storage/schema/park-ground-rules-schema';
import { ecosystemSchema } from '#server/infrastructure/storage/schema/ecosystem-schema';
import { migratePresidents } from '#server/baseball/league/governance/profiles';
import { disciplineSchema } from '#server/baseball/discipline/tendencies';
import { parkWallHeightSchema } from '#server/infrastructure/storage/schema/park-wall-height-schema';
import { fieldingTotalsSchema } from '#server/infrastructure/storage/schema/fielding-totals-schema';
import { fieldingOpportunitiesSchema } from '#server/infrastructure/storage/schema/fielding-opportunities-schema';
import {
  oppositionEvidenceSchema,
  oppositionRunnerEvidenceSchema,
} from '#server/infrastructure/storage/schema/opposition-evidence-schema';
import { coachingSchema } from '#server/infrastructure/storage/schema/coaching-schema';
import { honorClock } from '#server/baseball/honors/clock';
import { civicEconomySchema } from '#server/infrastructure/storage/schema/civic-economy-schema';
import { civicRailSchema } from '#server/infrastructure/storage/schema/civic-rail-schema';
import { civicProfileSchema } from '#server/infrastructure/storage/schema/civic-profile-schema';
import { announcementSchema } from '#server/world/news/announcement-schema';
import {
  cityEconomySchema,
  expandCityBusinessSectors,
} from '#server/infrastructure/storage/schema/city-economy-schema';
import {
  playerDevelopmentConversionSchema,
  playerDevelopmentSchema,
} from '#server/infrastructure/storage/schema/player-development-schema';
import { tradeSchema } from '#server/baseball/offseason/trades/schema';
import { tradeSeasonSchema } from '#server/infrastructure/storage/schema/trade-season-schema';
import {
  awardSchema,
  upgradeAwardSchema,
} from '#server/infrastructure/storage/schema/award-schema';
import { headlineSchema } from '#server/world/news/schema';
import { managerStrategySchema } from '#server/infrastructure/storage/schema/strategy/manager-strategy-schema';
import { interestRaritySchema } from '#server/infrastructure/storage/schema/interest-rarity-schema';
import { varyCityPopulation } from '#server/world/cities/population/population';
import { refreshMixedCities } from '#server/world/cities/repository';
import { rebaseCityBudget } from '#server/baseball/offseason/finance/city-budget';
import { cityBudgetFactor } from '#server/baseball/offseason/finance/allocation';
import { readCity } from '#server/world/cities/repository';
import type { LeagueClass } from '#models/league/classification';
import type { SchedulingMode } from '#models/league/league';
import { statsSchema } from '#server/infrastructure/storage/schema/stats-schema';
import { offseasonFinanceSchema } from '#server/infrastructure/storage/schema/offseason/finance-schema';
import { activateFundingSnapshots } from '#server/infrastructure/storage/schema/offseason/funding-schema';
import { activateOffseason } from '#server/infrastructure/storage/schema/offseason/activation';
import { offseasonMarketSchema } from '#server/infrastructure/storage/schema/offseason/market-schema';
import { publicationSchema } from '#server/infrastructure/storage/schema/offseason/publication-schema';
import { playerDebutSchema } from '#server/infrastructure/storage/schema/player-debut-schema';
import {
  scrubSchema,
  scrubLineupSchema,
  scrubPlaybackSchema,
} from '#server/infrastructure/storage/schema/scrub-schema';
import { creationSchema } from '#server/infrastructure/storage/schema/creation-schema';
import { teamReadinessSchema } from '#server/infrastructure/storage/schema/team-readiness-schema';
import { scoutingSchema } from '#server/infrastructure/storage/schema/scouting-schema';
import { playerOriginSchema } from '#server/infrastructure/storage/schema/player-origin-schema';
import { cityPresentationSchema } from '#server/infrastructure/storage/schema/city-presentation-schema';
import { worldEnrichmentSchema } from '#server/infrastructure/storage/schema/world-enrichment-schema';
import { migrateWorldManagers } from '#server/infrastructure/storage/schema/world-manager-schema';
import { migrateWorldPlayers } from '#server/infrastructure/storage/schema/world-player-schema';
import { fieldPresentationSchema } from '#server/infrastructure/storage/schema/field-presentation-schema';
import {
  clubUniformSchema,
  seasonBrandingSchema,
  expandedJerseySchema,
} from '#server/infrastructure/storage/schema/season-branding-schema';
import { pitchingDecisionsSchema } from '#server/infrastructure/storage/schema/pitching-decisions-schema';
import {
  addArtworkMetadata,
  artworkSchema,
} from '#server/infrastructure/storage/schema/artwork-schema';
import { relocateWorldCities } from '#server/infrastructure/storage/world/relocate-world-cities';
import type { DatabaseSync } from 'node:sqlite';
import {
  managerSchema,
  managerEditorSchema,
} from '#server/infrastructure/storage/schema/manager-schema';
import { allowEngineFour } from '#server/infrastructure/storage/schema/allow-engine-four';
import { substitutionSchema } from '#server/infrastructure/storage/schema/substitution-schema';
import {
  adminSchema,
  leaguePlaybackSchema,
} from '#server/infrastructure/storage/schema/admin-schema';
import { emergencySchema } from '#server/infrastructure/storage/schema/emergency-schema';
import { managementSchema } from '#server/infrastructure/storage/schema/management-schema';
import { backfillWorld } from '#server/infrastructure/storage/world/backfill-world';
import { backfillReserves } from '#server/world/seeding/players/store-roster';
import { generateSeasonName } from '#server/baseball/league/season-label';
import { parkVenueTuning, parkTierForCapacity } from '#data/generation/park-venues';
import { populationTier } from '#data/generation/city-regions';
import { temporaryEventSchema } from '#server/infrastructure/storage/schema/temporary-event-schema';
import { streakSchema } from '#server/baseball/league/streaks/schema';
import { pitchingStreakSchema } from '#server/baseball/league/streaks/pitching-schema';
import { streakActivationSchema } from '#server/baseball/league/streaks/activation-schema';
import { gameMetricSchema } from '#server/baseball/league/streaks/game-metric-schema';
import {
  backfillFarmDirectoryKeys,
  farmSchema,
} from '#server/infrastructure/storage/schema/farm-schema';
import { backfillTeamForm } from '#server/baseball/league/stats/team-form';
import { recordsSchema } from '#server/infrastructure/storage/schema/records-schema';
import { playerCivicFavoritesSchema } from '#server/infrastructure/storage/schema/player-civic-favorites-schema';
import {
  repairTimeProgressionSchema,
  timeProgressionSchema,
} from '#server/infrastructure/storage/schema/time-progression-schema';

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
  `
    ALTER TABLE leagues ADD COLUMN color TEXT NOT NULL DEFAULT '#295444';
    UPDATE leagues SET color='#285d83' WHERE accent='coast';
    ALTER TABLE season_league_branding ADD COLUMN color TEXT NOT NULL DEFAULT '#295444';
    UPDATE season_league_branding SET color='#285d83' WHERE accent='coast';
  `,
  `
    CREATE TABLE scouting_evaluations (
      league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL,
      grade TEXT NOT NULL CHECK(grade IN ('A','B','C','D','F')),
      games INTEGER NOT NULL CHECK(games >= 30),
      PRIMARY KEY(league_id,player_id)
    ) STRICT;
  `,
  `
    CREATE TABLE notable_game_tracking (
      game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('complete','forfeit')),
      fielders_complete INTEGER NOT NULL CHECK(fielders_complete IN (0,1))
    ) STRICT;
    CREATE TABLE notable_plays (
      game_id TEXT NOT NULL REFERENCES notable_game_tracking(game_id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('doublePlay','triplePlay','cycle','shutout','noHitter','perfectGame')),
      side TEXT NOT NULL CHECK(side IN ('away','home')),
      team_id TEXT NOT NULL,
      sequence INTEGER NOT NULL CHECK(sequence >= 0),
      inning INTEGER NOT NULL CHECK(inning >= 1),
      player_id TEXT,
      pitcher_ids TEXT CHECK(pitcher_ids IS NULL OR json_valid(pitcher_ids)),
      PRIMARY KEY(game_id,kind,side,sequence)
    ) STRICT;
    CREATE INDEX notable_plays_by_team ON notable_plays(team_id,kind);
    CREATE INDEX notable_plays_by_player ON notable_plays(player_id,kind) WHERE player_id IS NOT NULL;
  `,
  managerSchema,
  `ALTER TABLE playback_settings ADD COLUMN warmup_ms INTEGER NOT NULL DEFAULT 2000 CHECK(warmup_ms BETWEEN 2000 AND 10000);
   ALTER TABLE playback_settings ADD COLUMN wrapup_ms INTEGER NOT NULL DEFAULT 2000 CHECK(wrapup_ms BETWEEN 2000 AND 10000);
   ALTER TABLE league_game_runs ADD COLUMN stage TEXT;
   ALTER TABLE league_game_runs ADD COLUMN stage_until INTEGER;`,
  repairLifecycleColumns,
  repairManagerCredits,
  `CREATE TABLE IF NOT EXISTS game_club_reviews (
    game_id TEXT NOT NULL REFERENCES league_game_results(game_id) ON DELETE CASCADE,
    club_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    review TEXT NOT NULL CHECK(json_valid(review)),
    PRIMARY KEY(game_id,club_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS game_club_reviews_by_club ON game_club_reviews(club_id,season_id);`,
  managerEditorSchema,
  fieldPresentationSchema,
  migrateWorldPlayers,
  migrateWorldManagers,
  `ALTER TABLE managers RENAME COLUMN age_lines TO old_age_lines;
   ALTER TABLE managers ADD COLUMN age_lines INTEGER NOT NULL DEFAULT 1 CHECK(age_lines IN (0,1,2,3,4,5));
   UPDATE managers SET age_lines=old_age_lines;
   ALTER TABLE managers DROP COLUMN old_age_lines;`,
  worldEnrichmentSchema,
  cityPresentationSchema,
  `ALTER TABLE world_cities ADD COLUMN skyline TEXT CHECK(skyline IS NULL OR json_valid(skyline));`,
  playerOriginSchema,
  scoutingSchema,
  teamReadinessSchema,
  `ALTER TABLE world_settings ADD COLUMN map_data TEXT CHECK(map_data IS NULL OR json_valid(map_data));`,
  creationSchema,
  scrubSchema,
  scrubLineupSchema,
  scrubPlaybackSchema,
  `ALTER TABLE seasons RENAME COLUMN engine TO old_incident_engine;
   ALTER TABLE seasons ADD COLUMN engine INTEGER NOT NULL DEFAULT 1 CHECK(engine BETWEEN 1 AND 8);
   UPDATE seasons SET engine=old_incident_engine;
   ALTER TABLE seasons DROP COLUMN old_incident_engine;
   ALTER TABLE seasons RENAME COLUMN scorer_version TO old_incident_scorer;
   ALTER TABLE seasons ADD COLUMN scorer_version INTEGER NOT NULL DEFAULT 1 CHECK(scorer_version BETWEEN 1 AND 4);
   UPDATE seasons SET scorer_version=old_incident_scorer;
   ALTER TABLE seasons DROP COLUMN old_incident_scorer;`,
  `ALTER TABLE seasons RENAME COLUMN engine TO old_walk_engine;
   ALTER TABLE seasons ADD COLUMN engine INTEGER NOT NULL DEFAULT 1 CHECK(engine BETWEEN 1 AND 9);
   UPDATE seasons SET engine=old_walk_engine;
   ALTER TABLE seasons DROP COLUMN old_walk_engine;
   ALTER TABLE seasons RENAME COLUMN scorer_version TO old_walk_scorer;
   ALTER TABLE seasons ADD COLUMN scorer_version INTEGER NOT NULL DEFAULT 1 CHECK(scorer_version BETWEEN 1 AND 5);
   UPDATE seasons SET scorer_version=old_walk_scorer;
   ALTER TABLE seasons DROP COLUMN old_walk_scorer;`,
  statsSchema,
  playerDebutSchema,
  `CREATE TABLE world_regions (id TEXT PRIMARY KEY, name TEXT NOT NULL, locale_weights TEXT NOT NULL CHECK(json_valid(locale_weights)), revision INTEGER NOT NULL DEFAULT 0) STRICT;`,
  offseasonFinanceSchema,
  activateOffseason,
  scaleCityPopulations,
  varyExistingCityPopulations,
  expandedJerseySchema,
  offseasonMarketSchema,
  `CREATE TABLE league_catch_up (season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE, cutoff INTEGER NOT NULL) STRICT;`,
  `ALTER TABLE leagues ADD COLUMN letter_logos INTEGER NOT NULL DEFAULT 0 CHECK(letter_logos IN (0,1));`,
  `UPDATE seasons SET rules=json_set(rules,'$.playoffFormat','single-division-final-three')
   WHERE schedule_published=1
   AND number=(SELECT max(current.number) FROM seasons current WHERE current.league_id=seasons.league_id AND current.schedule_published=1)
   AND NOT EXISTS (SELECT 1 FROM season_playoffs p WHERE p.season_id=seasons.id)
   AND (SELECT count(*) FROM season_divisions d WHERE d.season_id=seasons.id)=1
   AND (SELECT count(*) FROM season_clubs c WHERE c.season_id=seasons.id)=4;`,
  publicationSchema,
  `CREATE TABLE manager_stats_receipts(game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE) STRICT;
   CREATE TABLE manager_stats(season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,manager_id TEXT NOT NULL REFERENCES managers(id) ON DELETE CASCADE,phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),games INTEGER NOT NULL,wins INTEGER NOT NULL,losses INTEGER NOT NULL,opening_changes INTEGER NOT NULL,tactical_moves INTEGER NOT NULL,substitutions INTEGER NOT NULL,mandatory_changes INTEGER NOT NULL,PRIMARY KEY(season_id,team_id,manager_id,phase)) STRICT;
   CREATE INDEX manager_stats_by_manager ON manager_stats(manager_id,season_id,team_id,phase);`,
  managerStrategySchema,
  interestRaritySchema,
  `CREATE TABLE stats_situational_receipts(game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE) STRICT;`,
  migrateWorldParks,
  activateFundingSnapshots,
  allowQuarterSeasonPreset,
  temporaryEventSchema,
  `CREATE TABLE stats_pitching_milestone_receipts (
     game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE
   ) STRICT;
   UPDATE stats_progress SET ready=0 WHERE singleton=1;`,
  streakSchema,
  pitchingStreakSchema,
  streakActivationSchema,
  addStreakPitchingEvidence,
  farmSchema,
  backfillFarmDirectoryKeys,
  `CREATE INDEX results_with_replay ON league_game_results(game_id) WHERE detail_retained=1;`,
  `ALTER TABLE playback_settings ADD COLUMN rest_start_minute INTEGER CHECK(rest_start_minute BETWEEN 0 AND 1439);
   ALTER TABLE playback_settings ADD COLUMN rest_end_minute INTEGER CHECK(rest_end_minute BETWEEN 0 AND 1439);`,
  `CREATE TABLE club_front_office_policies (
     team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
     revision INTEGER NOT NULL DEFAULT 0,
     seed INTEGER NOT NULL,
     policy_version TEXT NOT NULL,
     quirks TEXT NOT NULL CHECK(json_valid(quirks))
   ) STRICT;`,
  `ALTER TABLE offseason_clock ADD COLUMN repair_cursor TEXT;`,
  `CREATE TABLE offseason_tick_org_claims (
     tick_id INTEGER NOT NULL REFERENCES offseason_ticks(id) ON DELETE CASCADE,
     root_team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
     player_id TEXT NOT NULL REFERENCES players(id),
     team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK(role IN ('batter','pitcher')),
     need TEXT NOT NULL,
     PRIMARY KEY(tick_id,root_team_id,player_id)
   ) STRICT;
   CREATE INDEX offseason_org_claims_by_club ON offseason_tick_org_claims(tick_id,team_id);
   CREATE TABLE offseason_repair_receipts (
     operation_key TEXT PRIMARY KEY,
     need_key TEXT NOT NULL,
     season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
     team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK(role IN ('batter','pitcher')),
     outcome TEXT NOT NULL CHECK(outcome IN ('callup','generated','blocked')),
     player_id TEXT REFERENCES players(id),
     actor TEXT NOT NULL,
     reason TEXT NOT NULL,
     salary INTEGER NOT NULL DEFAULT 0 CHECK(salary>=0),
     budget_overrun INTEGER NOT NULL DEFAULT 0 CHECK(budget_overrun>=0),
     payload TEXT NOT NULL CHECK(json_valid(payload)),
     completed_at INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX offseason_repairs_by_team ON offseason_repair_receipts(season_id,team_id,completed_at);
   CREATE TABLE medical_roster_reserves (
     player_id TEXT PRIMARY KEY REFERENCES players(id),
     team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK(role IN ('batter','pitcher')),
     injured_player_id TEXT NOT NULL REFERENCES players(id),
     operation_key TEXT NOT NULL UNIQUE REFERENCES offseason_repair_receipts(operation_key),
     created_at INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX medical_reserves_by_team ON medical_roster_reserves(team_id,role);`,
  addRepairEmployerTeam,
  `CREATE INDEX transactions_by_team ON offseason_transactions(team_id,occurred_at DESC,id DESC);
   CREATE INDEX transactions_by_player ON offseason_transactions(player_id,occurred_at DESC,id DESC);`,
  addPublicTransactionVisibility,
  `CREATE TABLE stats_team_form (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    wins INTEGER NOT NULL, losses INTEGER NOT NULL,
    last_ten_wins INTEGER NOT NULL, last_ten_losses INTEGER NOT NULL,
    winning INTEGER NOT NULL CHECK(winning IN (0,1)), streak INTEGER NOT NULL,
    run_differential INTEGER NOT NULL, earned_runs INTEGER NOT NULL,
    PRIMARY KEY(season_id,team_id)
  ) STRICT;
  CREATE TABLE stats_current_hitting (
    league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    games INTEGER CHECK(games IS NULL OR games>0),
    PRIMARY KEY(league_id,phase,player_id)
  ) STRICT;`,
  backfillTeamForm,
  // Preserve the original migration number for saves that already rebuilt hitting streaks.
  'SELECT 1;',
  `CREATE TABLE stats_hitting_backfill (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    player_id TEXT NOT NULL DEFAULT '',
    ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1))
  ) STRICT;
  INSERT INTO stats_hitting_backfill(singleton) VALUES(1);`,
  `CREATE TABLE stats_current_extra_streaks (
    league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    metric TEXT NOT NULL CHECK(metric IN ('reaching','scoreless')),
    value INTEGER CHECK(value IS NULL OR value>0),
    PRIMARY KEY(league_id,phase,player_id,metric)
  ) STRICT;
  CREATE TABLE stats_extra_streak_backfill (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    player_id TEXT NOT NULL DEFAULT '',
    ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1))
  ) STRICT;
  INSERT INTO stats_extra_streak_backfill(singleton) VALUES(1);`,
  gameMetricSchema,
  headlineSchema,
  announcementSchema,
  tradeSchema,
  tradeSeasonSchema,
  awardSchema,
  upgradeAwardSchema,
  `CREATE TABLE season_closures (
    id TEXT PRIMARY KEY, target_kind TEXT NOT NULL CHECK(target_kind IN ('team','league')),
    target_id TEXT NOT NULL, season_id TEXT NOT NULL REFERENCES seasons(id),
    state TEXT NOT NULL CHECK(state IN ('pending','cancelled','committed')),
    revision INTEGER NOT NULL DEFAULT 0, requested_at INTEGER NOT NULL, closed_at INTEGER,
    reason TEXT NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX active_season_closure ON season_closures(target_kind,target_id)
    WHERE state IN ('pending','committed');
  CREATE INDEX pending_season_closures ON season_closures(state,season_id);`,
  `CREATE TABLE farm_market_reviews (
    season_id TEXT NOT NULL REFERENCES seasons(id), farm_team_id TEXT NOT NULL REFERENCES teams(id),
    operation_key TEXT NOT NULL UNIQUE, player_id TEXT REFERENCES players(id),
    replaced_player_id TEXT REFERENCES players(id), reviewed_at INTEGER NOT NULL,
    PRIMARY KEY(season_id,farm_team_id)
  ) STRICT;`,
  `CREATE TABLE market_pool_candidates (
    season_id TEXT NOT NULL REFERENCES seasons(id), player_id TEXT NOT NULL REFERENCES players(id),
    PRIMARY KEY(season_id,player_id)
  ) STRICT;
  CREATE TABLE market_pool_runs (
    season_id TEXT PRIMARY KEY REFERENCES seasons(id), completed_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE player_market_exposures (
    season_id TEXT NOT NULL REFERENCES seasons(id), player_id TEXT NOT NULL REFERENCES players(id),
    outcome TEXT NOT NULL CHECK(outcome IN ('unavailable','exposed','retired')), streak INTEGER NOT NULL,
    PRIMARY KEY(season_id,player_id)
  ) STRICT;
  CREATE TABLE player_unsigned_streaks (
    player_id TEXT PRIMARY KEY REFERENCES players(id), count INTEGER NOT NULL CHECK(count>=0)
  ) STRICT;
  CREATE TABLE market_activity (
    season_id TEXT NOT NULL REFERENCES seasons(id), operation_key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('generated','signing','renewal','release','retired','closure','farm-cleanup')),
    count INTEGER NOT NULL DEFAULT 1 CHECK(count>0), PRIMARY KEY(season_id,operation_key,kind)
  ) STRICT;`,
  recordsSchema,
  `CREATE TABLE manager_callup_forms (
    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    operation_key TEXT NOT NULL,
    modifier TEXT NOT NULL CHECK(json_valid(modifier))
  ) STRICT;
  CREATE INDEX manager_callup_forms_club ON manager_callup_forms(team_id,season_id);`,
  `CREATE TABLE pending_player_retirements (
    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    requested_at INTEGER NOT NULL
  ) STRICT;`,
  `ALTER TABLE league_playback_settings ADD COLUMN rest_override INTEGER NOT NULL DEFAULT 0 CHECK(rest_override IN (0,1));
   ALTER TABLE league_playback_settings ADD COLUMN rest_start_minute INTEGER CHECK(rest_start_minute BETWEEN 0 AND 1439);
   ALTER TABLE league_playback_settings ADD COLUMN rest_end_minute INTEGER CHECK(rest_end_minute BETWEEN 0 AND 1439);`,
  `CREATE TEMP TABLE saved_medical_reserves AS SELECT * FROM medical_roster_reserves;
   DROP TABLE medical_roster_reserves;
   CREATE TABLE expanded_repair_receipts (
     operation_key TEXT PRIMARY KEY,
     need_key TEXT NOT NULL,
     season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
     team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK(role IN ('batter','pitcher')),
     outcome TEXT NOT NULL CHECK(outcome IN ('callup','signed','generated','blocked')),
     player_id TEXT REFERENCES players(id),
     actor TEXT NOT NULL,
     reason TEXT NOT NULL,
     salary INTEGER NOT NULL DEFAULT 0 CHECK(salary>=0),
     budget_overrun INTEGER NOT NULL DEFAULT 0 CHECK(budget_overrun>=0),
     payload TEXT NOT NULL CHECK(json_valid(payload)),
     completed_at INTEGER NOT NULL,
     employer_team_id TEXT REFERENCES teams(id) ON DELETE CASCADE
   ) STRICT;
   INSERT INTO expanded_repair_receipts SELECT operation_key,need_key,season_id,team_id,role,outcome,
     player_id,actor,reason,salary,budget_overrun,payload,completed_at,employer_team_id FROM offseason_repair_receipts;
   DROP TABLE offseason_repair_receipts;
   ALTER TABLE expanded_repair_receipts RENAME TO offseason_repair_receipts;
   CREATE INDEX offseason_repairs_by_team ON offseason_repair_receipts(season_id,team_id,completed_at);
   CREATE TABLE medical_roster_reserves (
     player_id TEXT PRIMARY KEY REFERENCES players(id),
     team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK(role IN ('batter','pitcher')),
     injured_player_id TEXT NOT NULL REFERENCES players(id),
     operation_key TEXT NOT NULL UNIQUE REFERENCES offseason_repair_receipts(operation_key),
     created_at INTEGER NOT NULL
   ) STRICT;
   INSERT INTO medical_roster_reserves SELECT * FROM saved_medical_reserves;
   DROP TABLE saved_medical_reserves;`,
  `CREATE TABLE IF NOT EXISTS unsigned_repair_cursors (
     need_key TEXT PRIMARY KEY, player_id TEXT NOT NULL
   ) STRICT;
   CREATE TABLE IF NOT EXISTS in_season_roster_repairs (
     team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
     employer_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE
   ) STRICT;`,
  `ALTER TABLE in_season_roster_repairs ADD COLUMN game_id TEXT REFERENCES scheduled_games(id) ON DELETE SET NULL;`,
  `CREATE TABLE all_star_games (
    season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE,
    id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK(status IN ('pending','skipped','playing','final')),
    reason TEXT,
    selections TEXT NOT NULL CHECK(json_valid(selections)),
    frozen TEXT CHECK(frozen IS NULL OR json_valid(frozen)),
    cursor INTEGER NOT NULL DEFAULT 0 CHECK(cursor>=0),
    snapshot TEXT CHECK(snapshot IS NULL OR json_valid(snapshot)),
    CHECK((status IN ('pending','skipped') AND reason IS NOT NULL) OR
      (status IN ('playing','final') AND frozen IS NOT NULL AND snapshot IS NOT NULL))
  ) STRICT;
  CREATE INDEX all_star_pending ON all_star_games(status) WHERE status IN ('pending','playing');
  CREATE TABLE all_star_events (
    game_id TEXT NOT NULL REFERENCES all_star_games(id) ON DELETE CASCADE,
    sequence INTEGER NOT NULL CHECK(sequence>0),
    event TEXT NOT NULL CHECK(json_valid(event)),
    PRIMARY KEY(game_id,sequence)
  ) STRICT;`,
  playerDevelopmentSchema,
  cityEconomySchema,
  expandCityBusinessSectors,
  civicRailSchema,
  civicEconomySchema,
  civicProfileSchema,
  `ALTER TABLE world_regions ADD COLUMN polygons TEXT CHECK(polygons IS NULL OR json_valid(polygons));`,
  playerCivicFavoritesSchema,
  timeProgressionSchema,
  migratePlayerGender,
  `UPDATE headlines SET level='team' WHERE kind IN ('grandSlam','rosterPromotion','walkoffRbi');`,
  repairTimeProgressionSchema,
  coachingSchema,
  (database: DatabaseSync) => {
    honorClock(database, Date.now());
  },
  `
    CREATE TABLE scouting_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      league_id TEXT NOT NULL,
      period TEXT NOT NULL,
      games INTEGER NOT NULL,
      day TEXT,
      updated_at INTEGER NOT NULL,
      inputs TEXT NOT NULL CHECK(json_valid(inputs)),
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt INTEGER NOT NULL DEFAULT 0,
      UNIQUE(season_id,period)
    ) STRICT;
    CREATE TABLE trade_round_unavailable (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      PRIMARY KEY(season_id,team_id)
    ) STRICT;
  `,
  disciplineSchema,
  parkWallHeightSchema,
  fieldingTotalsSchema,
  fieldingOpportunitiesSchema,
  oppositionEvidenceSchema,
  parkGroundRulesSchema,
  oppositionRunnerEvidenceSchema,
  ecosystemSchema,
  migratePresidents,
  `CREATE INDEX IF NOT EXISTS season_clubs_by_team ON season_clubs(team_id,season_id);`,
  parkLayoutSchema,
  playerDevelopmentConversionSchema,
  `CREATE TABLE league_rerolls (
    id TEXT PRIMARY KEY, league_ids TEXT NOT NULL CHECK(json_valid(league_ids)),
    targets TEXT NOT NULL CHECK(json_valid(targets)), seed INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('replaying','failed','complete')),
    error TEXT, created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX pending_league_rerolls ON league_rerolls(created_at) WHERE state<>'complete';`,
  migrateLeagueRerollClock,
  umpireSchema,
  publicStatsSchema,
  repairPublicStatsSchema,
  repairParkPlayerTeamScope,
  visualStatsSchema,
] as const;

export function migrateLeagueRerollClock(database: DatabaseSync) {
  const columns = database.prepare('PRAGMA table_info(league_rerolls)').all();
  if (columns.some(({ name }) => name === 'replay_clock')) return;
  database.exec(`ALTER TABLE league_rerolls ADD COLUMN replay_clock INTEGER NOT NULL DEFAULT 0;
    UPDATE league_rerolls SET replay_clock=created_at;`);
}

function migratePlayerGender(database: DatabaseSync): void {
  // Some worlds applied this migration before time progression was added.
  if (
    database
      .prepare('PRAGMA table_xinfo(players)')
      .all()
      .some(({ name }) => name === 'gender')
  )
    return;
  database.exec(`UPDATE players SET player=json_set(player,'$.gender','M')
    WHERE json_extract(player,'$.gender') IS NULL;
    ALTER TABLE players ADD COLUMN gender TEXT GENERATED ALWAYS AS
      (coalesce(json_extract(player,'$.gender'),'M')) VIRTUAL CHECK(gender IN ('F','M'));
    CREATE TRIGGER players_default_gender AFTER INSERT ON players
    WHEN json_extract(NEW.player,'$.gender') IS NULL
    BEGIN UPDATE players SET player=json_set(player,'$.gender','M') WHERE id=NEW.id; END;`);
}

function addRepairEmployerTeam(database: DatabaseSync): void {
  const columns = database.prepare('PRAGMA table_info(offseason_repair_receipts)').all();
  if (!columns.some(({ name }) => name === 'employer_team_id'))
    database.exec(
      'ALTER TABLE offseason_repair_receipts ADD COLUMN employer_team_id TEXT REFERENCES teams(id) ON DELETE CASCADE',
    );
  database.exec(
    'UPDATE offseason_repair_receipts SET employer_team_id=team_id WHERE employer_team_id IS NULL',
  );
}

function addPublicTransactionVisibility(database: DatabaseSync): void {
  if (
    !database
      .prepare('PRAGMA table_info(offseason_transactions)')
      .all()
      .some(({ name }) => name === 'public_visible')
  ) {
    database.exec(
      'ALTER TABLE offseason_transactions ADD COLUMN public_visible INTEGER NOT NULL DEFAULT 0 CHECK(public_visible IN (0,1))',
    );
  }
  database.exec(`
    UPDATE offseason_transactions AS tx SET public_visible=1
    WHERE EXISTS (
      SELECT 1 FROM players p WHERE p.id=tx.player_id AND p.public_known=1 AND (
        tx.occurred_at >= (SELECT min(m.started_at) FROM player_memberships m
          JOIN teams t ON t.id=m.team_id JOIN divisions d ON d.id=t.division_id
          JOIN leagues l ON l.id=d.league_id WHERE m.player_id=p.id AND l.competition_kind='ordinary')
        OR tx.occurred_at>(SELECT tx2.occurred_at FROM offseason_transactions tx2
          WHERE tx2.player_id=p.id AND tx2.kind='release' AND tx2.source<>'contract-expiry'
          ORDER BY tx2.occurred_at,tx2.id LIMIT 1)
        OR tx.id=(SELECT tx2.id FROM offseason_transactions tx2
          WHERE tx2.player_id=p.id AND tx2.kind='release' AND tx2.source<>'contract-expiry'
          ORDER BY tx2.occurred_at,tx2.id LIMIT 1)
      )
    );
  `);
}

// Databases migrated while the streak ledger lacked this column still need it.
function addStreakPitchingEvidence(database: DatabaseSync): void {
  const columns = database.prepare('PRAGMA table_info(league_streak_games)').all();
  if (columns.some(({ name }) => name === 'pitching_evidence')) return;
  database.exec(
    "ALTER TABLE league_streak_games ADD COLUMN pitching_evidence TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(pitching_evidence))",
  );
}

function allowQuarterSeasonPreset(database: DatabaseSync): void {
  const columns = new Set(
    database
      .prepare('PRAGMA table_info(seasons)')
      .all()
      .map(({ name }) => String(name)),
  );
  if (columns.size === 0) throw new Error('The seasons table does not exist.');
  if (!columns.has('preset_override'))
    database.exec(
      "ALTER TABLE seasons ADD COLUMN preset_override TEXT CHECK(preset_override IS NULL OR preset_override='quarter')",
    );
}

function migrateWorldParks(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE world_parks (
      id TEXT PRIMARY KEY,
      city_id TEXT NOT NULL REFERENCES world_cities(id),
      name TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1000 AND 100000),
      tier TEXT NOT NULL CHECK (tier IN ('moon', 'earth', 'sun')),
      left_field_feet INTEGER NOT NULL CHECK (left_field_feet BETWEEN 250 AND 500),
      center_field_feet INTEGER NOT NULL CHECK (center_field_feet BETWEEN 250 AND 500),
      right_field_feet INTEGER NOT NULL CHECK (right_field_feet BETWEEN 250 AND 500),
      quirks TEXT NOT NULL CHECK (json_valid(quirks)),
      revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
    ) STRICT;
    ALTER TABLE teams ADD COLUMN park_id TEXT REFERENCES world_parks(id);
    CREATE INDEX world_parks_by_city ON world_parks(city_id, name, id);
    CREATE INDEX teams_by_park ON teams(park_id);
  `);
  const teams = database
    .prepare(
      `SELECT t.id,t.city_id,t.park,c.population
       FROM teams t JOIN world_cities c ON c.id=t.city_id
       WHERE t.park_id IS NULL ORDER BY t.city_id,t.id`,
    )
    .all();
  const parkByCityAndName = new Map<string, string>();
  const create = database.prepare(
    `INSERT INTO world_parks(id,city_id,name,capacity,tier,left_field_feet,center_field_feet,right_field_feet,quirks)
     VALUES(?,?,?,?,?,?,?,?, '[]')`,
  );
  const assign = database.prepare('UPDATE teams SET park_id=? WHERE id=?');
  for (const team of teams) {
    const cityId = String(team.city_id);
    const name = String(team.park).trim().replace(/\s+/g, ' ') || 'Ballpark';
    const normalizedName = name.normalize('NFKC').toLocaleLowerCase('en-US');
    const key = `${cityId}\0${normalizedName}`;
    let parkId = parkByCityAndName.get(key);
    if (!parkId) {
      const cityTier = populationTier(Number(team.population));
      const capacity = parkVenueTuning.capacity.defaults[cityTier];
      parkId = `legacy-park:${String(team.id)}`;
      create.run(
        parkId,
        cityId,
        name,
        capacity,
        parkTierForCapacity(capacity),
        parkVenueTuning.neutralWalls.leftField,
        parkVenueTuning.neutralWalls.centerField,
        parkVenueTuning.neutralWalls.rightField,
      );
      parkByCityAndName.set(key, parkId);
    }
    assign.run(parkId, team.id);
  }
  database.exec('ALTER TABLE teams DROP COLUMN park');
}

function repairLifecycleColumns(database: DatabaseSync): void {
  // A running dev server could apply the timing migration before the lifecycle fields were added.
  const columns = new Set(
    database
      .prepare('PRAGMA table_info(league_game_runs)')
      .all()
      .map(({ name }) => name),
  );
  if (!columns.has('stage')) database.exec('ALTER TABLE league_game_runs ADD COLUMN stage TEXT');
  if (!columns.has('stage_until'))
    database.exec('ALTER TABLE league_game_runs ADD COLUMN stage_until INTEGER');
}

function backfillSeasonNames(database: DatabaseSync): void {
  database.exec(
    'ALTER TABLE seasons ADD COLUMN display_name TEXT; ALTER TABLE seasons ADD COLUMN abbreviation TEXT;',
  );
  const update = database.prepare('UPDATE seasons SET display_name=?, abbreviation=? WHERE id=?');
  for (const { id, seed, scheduling_mode, opening_date } of database
    .prepare('SELECT id,seed,scheduling_mode,opening_date FROM seasons')
    .all()) {
    const mode = schedulingMode(scheduling_mode);
    const openingDate = typeof opening_date === 'string' ? opening_date : null;
    const { name, abbreviation } = generateSeasonName(String(id), Number(seed), mode, openingDate);
    update.run(name, abbreviation, id);
  }
}

function schedulingMode(value: unknown): SchedulingMode {
  if (value === 'constant' || value === 'real-time' || value === 'monthly') return value;
  throw new Error(`Invalid stored scheduling mode: ${String(value)}.`);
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

function repairManagerCredits(database: DatabaseSync): void {
  const columns = database.prepare('PRAGMA table_info(league_game_results)').all();
  if (!columns.some(({ name }) => name === 'manager_moves')) {
    database.exec(
      'ALTER TABLE league_game_results ADD COLUMN manager_moves TEXT CHECK(manager_moves IS NULL OR json_valid(manager_moves))',
    );
  }
}

function scaleCityPopulations(database: DatabaseSync): void {
  database.exec(
    'UPDATE world_cities SET population=max(1, CAST(population * 0.4 AS INTEGER)), revision=revision+1',
  );
  const teams = database
    .prepare(
      'SELECT t.id,t.city_id,l.classification FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id JOIN club_budgets b ON b.team_id=t.id WHERE t.city_id IS NOT NULL',
    )
    .all();
  const update = database.prepare(
    'UPDATE club_budgets SET annual_budget=max(1, CAST(round(annual_budget * ?) AS INTEGER)), revision=revision+1 WHERE team_id=?',
  );
  for (const team of teams) {
    const city = readCity(database, String(team.city_id));
    if (city) update.run(cityBudgetFactor(team.classification as LeagueClass, city), team.id);
  }
}

function varyExistingCityPopulations(database: DatabaseSync): void {
  const cities = database.prepare('SELECT id,population FROM world_cities ORDER BY id').all();
  const update = database.prepare(
    'UPDATE world_cities SET population=?,revision=revision+1 WHERE id=?',
  );
  const teams = database.prepare(
    'SELECT t.id,l.classification FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.city_id=?',
  );
  for (const row of cities) {
    const id = String(row.id);
    const before = readCity(database, id)!;
    const population = varyCityPopulation(Number(row.population), id);
    if (population === before.population) continue;
    update.run(population, id);
    const after = readCity(database, id)!;
    for (const team of teams.all(id)) {
      const classification = team.classification as LeagueClass;
      rebaseCityBudget(
        database,
        String(team.id),
        { classification, city: before },
        { classification, city: after },
      );
    }
  }
  refreshMixedCities(database);
}
