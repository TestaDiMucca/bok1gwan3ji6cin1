import type { DatabaseSync } from 'node:sqlite';

export const artworkSchema = `
  CREATE TABLE artwork (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK(kind IN ('logo','portrait')),
    svg TEXT NOT NULL,
    name TEXT NOT NULL,
    colors TEXT NOT NULL CHECK(json_valid(colors)),
    bytes INTEGER NOT NULL CHECK(bytes > 0),
    flagged_at INTEGER
  ) STRICT;
  CREATE TABLE upload_settings (
    id INTEGER PRIMARY KEY CHECK(id=1),
    quota_bytes INTEGER NOT NULL CHECK(quota_bytes > 0),
    cleanup_enabled INTEGER NOT NULL DEFAULT 0,
    last_cleanup INTEGER
  ) STRICT;
  INSERT INTO upload_settings(id,quota_bytes) VALUES(1,100000000);
  ALTER TABLE leagues ADD COLUMN logo_id TEXT REFERENCES artwork(id);
  ALTER TABLE leagues ADD COLUMN portrait_caps INTEGER NOT NULL DEFAULT 1 CHECK(portrait_caps IN (0,1));
  ALTER TABLE teams ADD COLUMN logo_id TEXT REFERENCES artwork(id);
`;

export function addArtworkMetadata(database: DatabaseSync) {
  const columns = new Set(
    database
      .prepare('PRAGMA table_info(artwork)')
      .all()
      .map(({ name }) => name),
  );
  if (!columns.has('name'))
    database.exec("ALTER TABLE artwork ADD COLUMN name TEXT NOT NULL DEFAULT 'Artwork.svg'");
  if (!columns.has('colors'))
    database.exec(
      "ALTER TABLE artwork ADD COLUMN colors TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(colors))",
    );
}
