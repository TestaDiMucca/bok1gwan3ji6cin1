export const scrubSchema = `
  CREATE TABLE scrub_settings (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    revision INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN(0,1)),
    daily_time TEXT NOT NULL,
    time_zone TEXT NOT NULL,
    effective_from INTEGER NOT NULL,
    last_date TEXT,
    last_outcome TEXT CHECK(last_outcome IN('started','skipped'))
  ) STRICT;
  CREATE TABLE scrub_current_game (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    id TEXT NOT NULL UNIQUE,
    slot_date TEXT NOT NULL,
    frozen TEXT NOT NULL CHECK(json_valid(frozen)),
    cursor INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK(status IN('playing','final')),
    snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
    readiness_applied INTEGER NOT NULL DEFAULT 0 CHECK(readiness_applied IN(0,1))
  ) STRICT;
`;

export const scrubLineupSchema = `
  CREATE TABLE scrub_lineup_plan (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    slot_date TEXT NOT NULL,
    scheduled_at INTEGER NOT NULL,
    effective_from INTEGER NOT NULL,
    assignments TEXT NOT NULL CHECK(json_valid(assignments))
  ) STRICT;
`;

export const scrubPlaybackSchema = `
  ALTER TABLE scrub_settings ADD COLUMN pitch_ms INTEGER
    CHECK(pitch_ms IS NULL OR pitch_ms BETWEEN 1000 AND 60000);
`;
