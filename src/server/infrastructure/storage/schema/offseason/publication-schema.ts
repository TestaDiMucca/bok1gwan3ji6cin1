export const publicationSchema = `
 CREATE TABLE league_publication_holds (
   league_id TEXT PRIMARY KEY REFERENCES leagues(id) ON DELETE CASCADE
 ) STRICT;
 CREATE TABLE season_publication_requests (
   id TEXT PRIMARY KEY,state TEXT NOT NULL CHECK(state IN ('queued','catching-up','published','failed','cancelled')),
   revision INTEGER NOT NULL DEFAULT 0,requested_at INTEGER NOT NULL,actor TEXT NOT NULL,
   mode TEXT NOT NULL CHECK(mode IN ('monthly','real-time')),period TEXT NOT NULL CHECK(period IN ('current','next')),
   calendar_time_zone TEXT NOT NULL,requested_opening_date TEXT NOT NULL,resolved_opening_date TEXT,
   catch_up_cutoff INTEGER,error TEXT
 ) STRICT;
 CREATE TABLE season_publication_targets (
   request_id TEXT NOT NULL REFERENCES season_publication_requests(id) ON DELETE CASCADE,
   league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,source_season_id TEXT,
   draft_revision INTEGER NOT NULL,published_season_id TEXT,published_season INTEGER,
   active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),PRIMARY KEY(request_id,league_id)
 ) STRICT;
 CREATE UNIQUE INDEX one_pending_publication ON season_publication_targets(league_id) WHERE active=1;
 CREATE INDEX publication_requests_by_state ON season_publication_requests(state,requested_at);
`;
