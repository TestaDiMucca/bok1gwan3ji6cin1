import type { DatabaseSync } from 'node:sqlite';
import anyAscii from 'any-ascii';

export const farmSchema = `
  ALTER TABLE leagues ADD COLUMN competition_kind TEXT NOT NULL DEFAULT 'ordinary'
    CHECK(competition_kind IN ('ordinary','farm'));
  ALTER TABLE players ADD COLUMN public_known INTEGER NOT NULL DEFAULT 1
    CHECK(public_known IN (0,1));
  ALTER TABLE players ADD COLUMN surname_sort TEXT NOT NULL DEFAULT '';
  ALTER TABLE players ADD COLUMN surname_initial TEXT NOT NULL DEFAULT '#';
  ALTER TABLE players ADD COLUMN name_sort TEXT NOT NULL DEFAULT '';
  ALTER TABLE players ADD COLUMN primary_position TEXT;
  ALTER TABLE players ADD COLUMN hometown_id TEXT;
  ALTER TABLE club_season_allocations ADD COLUMN farm_allowance INTEGER NOT NULL DEFAULT 0
    CHECK(farm_allowance>=0);
  ALTER TABLE offseason_tick_players ADD COLUMN employer_team_id TEXT;
  ALTER TABLE offseason_tick_players ADD COLUMN source_slot INTEGER;
  ALTER TABLE stats_progress ADD COLUMN ordinary_revision INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX offseason_pool_by_employer ON offseason_tick_players(tick_id,employer_team_id,role,ordinal);
  CREATE INDEX players_known_surname ON players(surname_sort,id) WHERE public_known=1;
  CREATE INDEX players_known_initial_surname ON players(surname_initial,surname_sort,id) WHERE public_known=1;
  CREATE INDEX players_known_hometown_name ON players(hometown_id,name_sort,id) WHERE public_known=1;
  CREATE TRIGGER players_directory_keys_insert AFTER INSERT ON players
  BEGIN
    UPDATE players SET
      surname_sort=lower(coalesce(nullif(json_extract(NEW.player,'$.lastName'),''),json_extract(NEW.player,'$.name'),'')),
      surname_initial=CASE WHEN substr(upper(coalesce(nullif(json_extract(NEW.player,'$.lastName'),''),json_extract(NEW.player,'$.name'),'')),1,1) GLOB '[A-Z]'
        THEN substr(upper(coalesce(nullif(json_extract(NEW.player,'$.lastName'),''),json_extract(NEW.player,'$.name'),'')),1,1) ELSE '#' END,
      name_sort=lower(coalesce(json_extract(NEW.player,'$.name'),'')),
      primary_position=CASE WHEN NEW.role='pitcher' THEN 'P' ELSE json_extract(NEW.player,'$.position') END,
      hometown_id=coalesce(json_extract(NEW.player,'$.hometown'),json_extract(NEW.player,'$.birthplace.cityId'))
    WHERE id=NEW.id;
  END;
  CREATE TRIGGER players_directory_keys_update AFTER UPDATE OF player,role ON players
  BEGIN
    UPDATE players SET
      surname_sort=lower(coalesce(nullif(json_extract(NEW.player,'$.lastName'),''),json_extract(NEW.player,'$.name'),'')),
      surname_initial=CASE WHEN substr(upper(coalesce(nullif(json_extract(NEW.player,'$.lastName'),''),json_extract(NEW.player,'$.name'),'')),1,1) GLOB '[A-Z]'
        THEN substr(upper(coalesce(nullif(json_extract(NEW.player,'$.lastName'),''),json_extract(NEW.player,'$.name'),'')),1,1) ELSE '#' END,
      name_sort=lower(coalesce(json_extract(NEW.player,'$.name'),'')),
      primary_position=CASE WHEN NEW.role='pitcher' THEN 'P' ELSE json_extract(NEW.player,'$.position') END,
      hometown_id=coalesce(json_extract(NEW.player,'$.hometown'),json_extract(NEW.player,'$.birthplace.cityId'))
    WHERE id=NEW.id;
  END;
  CREATE TRIGGER player_visibility_is_sticky BEFORE UPDATE OF public_known ON players
  WHEN OLD.public_known=1 AND NEW.public_known=0
  BEGIN SELECT RAISE(ABORT,'Known player visibility is permanent'); END;

  CREATE TABLE club_farm_links (
    parent_team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    farm_team_id TEXT NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('automatic','explicit')),
    active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
    CHECK(parent_team_id<>farm_team_id),
    PRIMARY KEY(parent_team_id,farm_team_id)
  ) STRICT;
  CREATE UNIQUE INDEX active_farm_parent ON club_farm_links(parent_team_id) WHERE active=1;

  CREATE TABLE farm_provisioning (
    parent_team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
    farm_team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK(status IN ('pending','provisioning','ready','blocked')),
    completed_players INTEGER NOT NULL DEFAULT 0 CHECK(completed_players>=0),
    required_players INTEGER NOT NULL CHECK(required_players>0),
    next_player INTEGER NOT NULL DEFAULT 0 CHECK(next_player>=0),
    blocked_reason TEXT,
    revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0)
  ) STRICT;
  CREATE TABLE farm_move_receipts (
    operation_key TEXT NOT NULL,
    player_id TEXT NOT NULL REFERENCES players(id),
    from_team_id TEXT NOT NULL REFERENCES teams(id),
    to_team_id TEXT NOT NULL REFERENCES teams(id),
    slot INTEGER NOT NULL CHECK(slot>0),
    reason TEXT NOT NULL CHECK(reason IN ('callup','demotion','repair','override')),
    completed_at INTEGER NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    PRIMARY KEY(operation_key,player_id)
  ) STRICT;
  CREATE INDEX farm_moves_by_player ON farm_move_receipts(player_id,completed_at);
  CREATE TABLE farm_decision_state (
    parent_team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    farm_team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    last_cutoff TEXT,
    last_merit_at INTEGER,
    revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
    PRIMARY KEY(parent_team_id,farm_team_id)
  ) STRICT;
  CREATE TABLE farm_decision_receipts (
    parent_team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    source_game_id TEXT NOT NULL REFERENCES scheduled_games(id) ON DELETE CASCADE,
    phase TEXT NOT NULL DEFAULT 'final' CHECK(phase IN ('prepare','final')),
    cutoff TEXT,
    outcome TEXT NOT NULL CHECK(outcome IN ('moved','unchanged','deferred-live')),
    completed_at INTEGER NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    PRIMARY KEY(parent_team_id,source_game_id,phase)
  ) STRICT;
  CREATE INDEX farm_decisions_by_source ON farm_decision_receipts(source_game_id,parent_team_id);
  CREATE TABLE farm_bootstrap_receipts (
    operation_key TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    club_season_ordinal INTEGER NOT NULL CHECK(club_season_ordinal>0),
    previous_budget INTEGER NOT NULL CHECK(previous_budget>0),
    allowance INTEGER NOT NULL CHECK(allowance>0),
    completed_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE farm_settings (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
    daily_time TEXT NOT NULL DEFAULT '19:00',
    time_zone TEXT NOT NULL,
    effective_from INTEGER NOT NULL,
    last_date TEXT,
    last_outcome TEXT CHECK(last_outcome IN ('played','off-day','blocked')),
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE farm_days (
    local_date TEXT PRIMARY KEY,
    settings_revision INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('preparing','playing','final','off-day','blocked')),
    claimed_at INTEGER NOT NULL,
    scheduled_at INTEGER NOT NULL,
    finished_at INTEGER,
    blocked_reason TEXT
  ) STRICT;
  CREATE INDEX farm_days_by_status ON farm_days(status,local_date);
  CREATE TABLE farm_day_build_batches (
    local_date TEXT NOT NULL REFERENCES farm_days(local_date) ON DELETE CASCADE,
    league_class TEXT NOT NULL CHECK(league_class IN ('earth','moon')),
    batch_index INTEGER NOT NULL CHECK(batch_index>=0),
    team_ids TEXT NOT NULL CHECK(json_valid(team_ids)),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','done')),
    game_count INTEGER NOT NULL DEFAULT 0 CHECK(game_count>=0),
    PRIMARY KEY(local_date,league_class,batch_index)
  ) STRICT;
  CREATE INDEX farm_day_build_pending ON farm_day_build_batches(local_date,status,league_class,batch_index);
  CREATE TABLE farm_day_teams (
    local_date TEXT NOT NULL REFERENCES farm_days(local_date) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id),
    league_class TEXT NOT NULL CHECK(league_class IN ('earth','moon')),
    bye INTEGER NOT NULL CHECK(bye IN (0,1)),
    team_revision INTEGER NOT NULL,
    game_id TEXT REFERENCES scheduled_games(id) ON DELETE CASCADE,
    PRIMARY KEY(local_date,team_id)
  ) STRICT;
  CREATE TABLE farm_final_receipts (
    game_id TEXT PRIMARY KEY REFERENCES scheduled_games(id) ON DELETE CASCADE,
    local_date TEXT NOT NULL REFERENCES farm_days(local_date),
    processed_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX farm_day_team_history ON farm_day_teams(team_id,league_class,local_date,game_id);
  CREATE INDEX farm_finals_by_date ON farm_final_receipts(local_date,game_id);
  CREATE TABLE farm_pool_team_metrics (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    league_class TEXT NOT NULL CHECK(league_class IN ('earth','moon')),
    games INTEGER NOT NULL DEFAULT 0 CHECK(games>=0),
    byes INTEGER NOT NULL DEFAULT 0 CHECK(byes>=0),
    last_bye TEXT,
    PRIMARY KEY(team_id,league_class)
  ) STRICT;
  CREATE TABLE farm_day_player_claims (
    local_date TEXT NOT NULL REFERENCES farm_days(local_date) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id),
    game_id TEXT NOT NULL REFERENCES league_game_results(game_id) ON DELETE CASCADE,
    PRIMARY KEY(local_date,player_id)
  ) STRICT;
  CREATE TABLE farm_skipped_ranges (
    first_date TEXT NOT NULL,
    last_date TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY(first_date,last_date),
    CHECK(first_date<=last_date)
  ) STRICT;
`;

export function backfillFarmDirectoryKeys(db: DatabaseSync): void {
  const next = db.prepare('SELECT id,role,player FROM players WHERE id>? ORDER BY id LIMIT 500');
  const update = db.prepare(
    `UPDATE players SET surname_sort=?,surname_initial=?,name_sort=?,primary_position=?,hometown_id=?
     WHERE id=?`,
  );
  let cursor = '';
  while (true) {
    const batch = next.all(cursor);
    if (!batch.length) break;
    for (const row of batch) {
      const profile = JSON.parse(String(row.player)) as Record<string, unknown>;
      const first = String(profile.firstName ?? '').trim();
      const last = String(profile.lastName ?? '').trim();
      const display = String(profile.name ?? `${first} ${last}`).trim();
      const surname = (last || display.split(/\s+/).at(-1) || '').normalize('NFKC');
      const asciiSurname = anyAscii(surname).toUpperCase();
      const asciiName = anyAscii(display).toUpperCase();
      const hometown =
        typeof profile.hometown === 'string'
          ? profile.hometown
          : profile.birthplace &&
              typeof profile.birthplace === 'object' &&
              (profile.birthplace as Record<string, unknown>).kind === 'city'
            ? String((profile.birthplace as Record<string, unknown>).cityId)
            : null;
      const position = String(row.role) === 'pitcher' ? 'P' : String(profile.position ?? '');
      update.run(
        asciiSurname,
        asciiSurname[0] && /[A-Z]/.test(asciiSurname[0]) ? asciiSurname[0] : '#',
        asciiName,
        position || null,
        hometown,
        row.id,
      );
      cursor = String(row.id);
    }
  }
}
