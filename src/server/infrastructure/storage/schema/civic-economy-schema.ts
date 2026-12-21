import type { DatabaseSync } from 'node:sqlite';

export function civicEconomySchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE city_events (
      id TEXT PRIMARY KEY,
      city_id TEXT NOT NULL REFERENCES world_cities(id),
      name TEXT NOT NULL,
      day TEXT NOT NULL,
      cancelled INTEGER NOT NULL DEFAULT 0 CHECK(cancelled IN (0,1))
    ) STRICT;
    CREATE INDEX city_event_calendar ON city_events(city_id,day,id);
    CREATE TABLE game_attendance (
      game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE,
      city_id TEXT NOT NULL,
      park_id TEXT NOT NULL,
      club TEXT NOT NULL,
      day TEXT NOT NULL,
      dated INTEGER NOT NULL CHECK(dated IN (0,1)),
      capacity INTEGER NOT NULL CHECK(capacity>=0),
      admissions INTEGER NOT NULL CHECK(admissions BETWEEN 0 AND capacity),
      event_ids TEXT NOT NULL CHECK(json_valid(event_ids)),
      population INTEGER NOT NULL CHECK(population>=0),
      audience INTEGER NOT NULL CHECK(audience>=0),
      policy_version INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX attendance_park_day ON game_attendance(park_id,day) WHERE dated=1;
    CREATE INDEX attendance_city_day ON game_attendance(city_id,day DESC,game_id);
    CREATE TABLE club_ticket_receipts (
      game_id TEXT PRIMARY KEY REFERENCES game_attendance(game_id) ON DELETE CASCADE,
      team_id TEXT NOT NULL,
      milliunits INTEGER NOT NULL CHECK(milliunits>=0)
    ) STRICT;
  `);
}
