import type { DatabaseSync } from 'node:sqlite';

export function cityEconomySchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE city_economy_state (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), seed INTEGER NOT NULL,
      last_year INTEGER
    ) STRICT;
    CREATE TABLE city_business_seeds (
      city_id TEXT PRIMARY KEY REFERENCES world_cities(id) ON DELETE CASCADE
    ) STRICT;
  `);
  cityBusinessSchema(db);
  db.exec(`
    CREATE TABLE city_economy_years (
      year INTEGER PRIMARY KEY, skipped_from INTEGER
    ) STRICT;
    ALTER TABLE club_season_allocations ADD COLUMN sponsorship_bonus INTEGER NOT NULL DEFAULT 0;
  `);
}

function cityBusinessSchema(db: DatabaseSync, expanded = false) {
  db.exec(`
    CREATE TABLE city_businesses (
      id TEXT PRIMARY KEY, name TEXT NOT NULL,
      sector TEXT NOT NULL CHECK(sector IN ('bakery','books','clothing','cafe','grocer','hardware','hotel','music','pharmacy','restaurant','sports','workshop'${expanded ? ",'services','manufacturing','logistics','energy'" : ''})),
      size TEXT NOT NULL CHECK(size IN ('small','medium','large')),
      city_id TEXT NOT NULL REFERENCES world_cities(id),
      status TEXT NOT NULL CHECK(status IN ('active','closed')),
      banner TEXT, revision INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX city_business_location ON city_businesses(city_id,status,id);
    CREATE TABLE city_business_history (
      id INTEGER PRIMARY KEY, business_id TEXT NOT NULL REFERENCES city_businesses(id),
      year INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('opened','closed','relocated','edited')),
      from_city_id TEXT REFERENCES world_cities(id), to_city_id TEXT REFERENCES world_cities(id)
    ) STRICT;
    CREATE TABLE business_annual_budgets (
      business_id TEXT NOT NULL REFERENCES city_businesses(id), year INTEGER NOT NULL,
      amount INTEGER NOT NULL CHECK(amount>0), policy_version TEXT NOT NULL,
      PRIMARY KEY(business_id,year)
    ) STRICT;
    CREATE TABLE club_sponsorships (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, ordinal INTEGER NOT NULL, business_id TEXT NOT NULL REFERENCES city_businesses(id),
      year INTEGER NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
      source TEXT NOT NULL CHECK(source IN ('automatic','manual')), policy_version TEXT NOT NULL,
      PRIMARY KEY(team_id,ordinal,business_id)
    ) STRICT;
    CREATE INDEX business_sponsorship_year ON club_sponsorships(business_id,year);
    CREATE TABLE club_sponsorship_overrides (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, ordinal INTEGER NOT NULL, business_id TEXT REFERENCES city_businesses(id),
      amount INTEGER NOT NULL CHECK(amount>=0), PRIMARY KEY(team_id,ordinal),
      CHECK((business_id IS NULL AND amount=0) OR (business_id IS NOT NULL AND amount>0))
    ) STRICT;
  `);
}

export function expandCityBusinessSectors(db: DatabaseSync) {
  const schema = db.prepare("SELECT sql FROM sqlite_schema WHERE name='city_businesses'").get();
  if (String(schema?.sql).includes("'services'")) return;
  // Preserve dependent rows while replacing the sector constraint.
  const tables = [
    'city_businesses',
    'city_business_history',
    'business_annual_budgets',
    'club_sponsorships',
    'club_sponsorship_overrides',
  ];
  for (const table of tables) db.exec(`CREATE TEMP TABLE saved_${table} AS SELECT * FROM ${table}`);
  for (const table of [...tables].reverse()) db.exec(`DROP TABLE ${table}`);
  cityBusinessSchema(db, true);
  for (const table of tables) {
    db.exec(`INSERT INTO ${table} SELECT * FROM saved_${table}; DROP TABLE saved_${table}`);
  }
}
