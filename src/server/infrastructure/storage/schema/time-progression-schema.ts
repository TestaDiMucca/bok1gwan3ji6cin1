import type { DatabaseSync } from 'node:sqlite';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { randomFor, randomInteger } from '#helpers/generation/selection';

export function repairTimeProgressionSchema(db: DatabaseSync) {
  // Earlier development builds could advance the version past this migration.
  if (
    !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_time_state'").get()
  )
    timeProgressionSchema(db);
}

export function timeProgressionSchema(db: DatabaseSync) {
  const year = Number(
    new Intl.DateTimeFormat('en', { timeZone: hostTimeZone(), year: 'numeric' }).format(Date.now()),
  );
  db.exec(`
    ALTER TABLE world_settings ADD COLUMN aging_enabled INTEGER NOT NULL DEFAULT 1 CHECK(aging_enabled IN (0,1));
    ALTER TABLE world_settings ADD COLUMN civic_min INTEGER NOT NULL DEFAULT 12 CHECK(civic_min BETWEEN 0 AND 100);
    ALTER TABLE world_settings ADD COLUMN civic_max INTEGER NOT NULL DEFAULT 36 CHECK(civic_max BETWEEN civic_min AND 100);
    ALTER TABLE civic_figures ADD COLUMN starred INTEGER NOT NULL DEFAULT 0 CHECK(starred IN (0,1));
    ALTER TABLE civic_figures ADD COLUMN locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0,1));
    ALTER TABLE civic_figures ADD COLUMN protected_until TEXT;
    ALTER TABLE civic_figures ADD COLUMN source_player_id TEXT REFERENCES players(id) ON DELETE SET NULL;
    ALTER TABLE civic_figures ADD COLUMN template_id TEXT;
    ALTER TABLE civic_figures ADD COLUMN template_origin TEXT CHECK(template_origin IS NULL OR json_valid(template_origin));
    CREATE UNIQUE INDEX civic_source_player ON civic_figures(source_player_id) WHERE source_player_id IS NOT NULL;
    CREATE UNIQUE INDEX civic_local_template ON civic_figures(template_id) WHERE template_id IS NOT NULL;
    CREATE TABLE civic_lifecycle (
      id INTEGER PRIMARY KEY CHECK(id=1), initialized INTEGER NOT NULL DEFAULT 0,
      last_month INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE civic_month_reviews (month INTEGER PRIMARY KEY) STRICT;
    CREATE TABLE civic_template_outbox (
      id TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK(json_valid(payload)), created_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE civic_template_cache (
      id TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK(json_valid(payload))
    ) STRICT;
    CREATE TABLE civic_visit_evidence (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, influence INTEGER NOT NULL,
      visits TEXT NOT NULL CHECK(json_valid(visits)), favorites TEXT NOT NULL CHECK(json_valid(favorites)),
      departed_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE world_identity (
      id INTEGER PRIMARY KEY CHECK(id=1), world_id TEXT NOT NULL, lineage TEXT NOT NULL
    ) STRICT;
    INSERT INTO world_identity VALUES(1,'default',lower(hex(randomblob(16))));
    ALTER TABLE managers ADD COLUMN source_player_id TEXT REFERENCES players(id) ON DELETE SET NULL;
    CREATE UNIQUE INDEX manager_source_player ON managers(source_player_id) WHERE source_player_id IS NOT NULL;
    CREATE TABLE player_career_links (
      player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      career TEXT NOT NULL CHECK(career IN ('civic','manager','retired')),
      evidence TEXT NOT NULL CHECK(json_valid(evidence))
    ) STRICT;
    ALTER TABLE offseason_tick_players ADD COLUMN time_overrides TEXT CHECK(time_overrides IS NULL OR json_valid(time_overrides));
    ALTER TABLE offseason_tick_players ADD COLUMN time_burden REAL CHECK(time_burden BETWEEN 0 AND 1);
    CREATE TABLE world_time_state (
      id INTEGER PRIMARY KEY CHECK(id=1), last_year INTEGER NOT NULL, tick INTEGER NOT NULL DEFAULT 0,
      policy_version INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE TABLE world_time_ticks (
      first_tick INTEGER PRIMARY KEY, last_tick INTEGER NOT NULL, first_year INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE player_time (
      player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      last_tick INTEGER NOT NULL, overrides TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(overrides)),
      burden_override REAL CHECK(burden_override BETWEEN 0 AND 1), revision INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE manager_time (
      manager_id TEXT PRIMARY KEY REFERENCES managers(id) ON DELETE CASCADE,
      age INTEGER CHECK(age BETWEEN 18 AND 120), last_tick INTEGER NOT NULL,
      retirement_pending INTEGER NOT NULL DEFAULT 0 CHECK(retirement_pending IN (0,1)),
      retired INTEGER NOT NULL DEFAULT 0 CHECK(retired IN (0,1))
    ) STRICT;
    CREATE TABLE time_admin_audit (
      id INTEGER PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      actor TEXT NOT NULL, at INTEGER NOT NULL, previous TEXT NOT NULL, next TEXT NOT NULL
    ) STRICT;
    CREATE TABLE injury_game_exposure (
      game_id TEXT NOT NULL REFERENCES league_game_results(game_id) ON DELETE CASCADE,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      club_id TEXT NOT NULL REFERENCES teams(id), season_id TEXT NOT NULL REFERENCES seasons(id),
      world_year INTEGER NOT NULL, missed INTEGER NOT NULL CHECK(missed IN (0,1)),
      batting_pa INTEGER NOT NULL DEFAULT 0, field_outs INTEGER NOT NULL DEFAULT 0,
      dh_outs INTEGER NOT NULL DEFAULT 0, pitching_outs INTEGER NOT NULL DEFAULT 0,
      start_outs INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(game_id,player_id)
    ) STRICT;
    CREATE INDEX injury_exposure_by_player ON injury_game_exposure(player_id,world_year);
    CREATE TABLE career_year_reviews (
      person_kind TEXT NOT NULL CHECK(person_kind IN ('player','manager')),
      person_id TEXT NOT NULL, world_year INTEGER NOT NULL, reason TEXT NOT NULL,
      PRIMARY KEY(person_kind,person_id,world_year)
    ) STRICT;
    CREATE TABLE player_career_intents (
      player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      world_year INTEGER NOT NULL, reason TEXT NOT NULL, team_id TEXT REFERENCES teams(id),
      attempts INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE player_role_reviews (
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      world_year INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','changed','unchanged')),
      attempts INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(player_id,world_year)
    ) STRICT;
    CREATE TRIGGER initialize_player_time AFTER INSERT ON players BEGIN
      INSERT INTO player_time(player_id,last_tick) SELECT NEW.id,tick FROM world_time_state WHERE id=1;
    END;
    CREATE TRIGGER initialize_manager_time AFTER INSERT ON managers BEGIN
      INSERT INTO manager_time(manager_id,last_tick) SELECT NEW.id,tick FROM world_time_state WHERE id=1;
    END;
  `);
  db.prepare('INSERT INTO world_time_state(id,last_year) VALUES(1,?)').run(year);
  const month =
    year * 12 +
    Number(
      new Intl.DateTimeFormat('en', { timeZone: hostTimeZone(), month: 'numeric' }).format(
        Date.now(),
      ),
    ) -
    1;
  db.prepare('INSERT INTO civic_lifecycle VALUES(1,?,?)').run(
    Number(Boolean(db.prepare('SELECT 1 FROM civic_figures LIMIT 1').get())),
    month,
  );
  db.exec('INSERT INTO player_time(player_id,last_tick) SELECT id,0 FROM players');
  const insert = db.prepare('INSERT INTO manager_time(manager_id,age,last_tick) VALUES(?,?,0)');
  for (const { id } of db.prepare('SELECT id FROM managers ORDER BY id').all())
    insert.run(id, randomInteger(randomFor(0, `manager/age/${id}`), 35, 65));
}
