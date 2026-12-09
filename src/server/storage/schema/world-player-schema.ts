import type { DatabaseSync } from 'node:sqlite';

/** Profiles are world identities. A membership is a separate, replaceable association. */
export function migrateWorldPlayers(db: DatabaseSync): void {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='roster_players'").get())
    return;
  db.exec(`CREATE TABLE players (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK(role IN ('batter','pitcher')),
    player TEXT NOT NULL CHECK(json_valid(player)),
    revision INTEGER NOT NULL DEFAULT 0,
    retired INTEGER NOT NULL DEFAULT 0 CHECK(retired IN (0,1)),
    UNIQUE(id,role)
  ) STRICT;
  CREATE TABLE player_memberships (
    id INTEGER PRIMARY KEY,
    player_id TEXT NOT NULL,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('batter','pitcher')),
    slot INTEGER NOT NULL CHECK(slot>0),
    started_at INTEGER NOT NULL DEFAULT 0,
    ended_at INTEGER,
    FOREIGN KEY(player_id,role) REFERENCES players(id,role)
  ) STRICT;
  CREATE UNIQUE INDEX one_player_club ON player_memberships(player_id) WHERE ended_at IS NULL;
  CREATE UNIQUE INDEX one_roster_slot ON player_memberships(team_id,role,slot) WHERE ended_at IS NULL;
  CREATE INDEX player_membership_history ON player_memberships(player_id,id);
  CREATE TABLE player_identity_remaps (
    source TEXT NOT NULL CHECK(source='unsigned_players'),
    previous_id TEXT NOT NULL,
    player_id TEXT NOT NULL REFERENCES players(id),
    PRIMARY KEY(source,previous_id)
  ) STRICT;
  INSERT INTO players(id,role,player,revision,retired) SELECT id,role,player,revision,retired FROM roster_players;
  INSERT INTO player_memberships(player_id,team_id,role,slot,ended_at)
    SELECT id,team_id,role,slot,CASE WHEN retired=1 THEN 0 END FROM roster_players;`);
  migrateUnsigned(db);
  rebuildInjuries(db);
  db.exec(`DROP TABLE unsigned_players;
    DROP TABLE roster_players;
    CREATE VIEW club_roster AS
      SELECT p.id,m.team_id,p.role,m.slot,p.player,p.revision,p.retired
      FROM players p JOIN player_memberships m ON m.player_id=p.id
      WHERE m.ended_at IS NULL OR (p.retired=1 AND m.id=(SELECT max(last.id) FROM player_memberships last WHERE last.player_id=p.id));
    CREATE TRIGGER retire_player_membership AFTER UPDATE OF retired ON players WHEN NEW.retired=1
    BEGIN UPDATE player_memberships SET ended_at=0 WHERE player_id=NEW.id AND ended_at IS NULL; END;
    CREATE TRIGGER no_retired_membership BEFORE INSERT ON player_memberships
    WHEN NEW.ended_at IS NULL AND (SELECT retired FROM players WHERE id=NEW.player_id)=1
    BEGIN SELECT RAISE(ABORT,'A retired player cannot join a club'); END;`);
}

function migrateUnsigned(db: DatabaseSync) {
  const existing = db.prepare('SELECT role,player,revision FROM players WHERE id=?');
  const insert = db.prepare('INSERT INTO players(id,role,player,revision) VALUES(?,?,?,?)');
  const map = db.prepare(
    "INSERT INTO player_identity_remaps(source,previous_id,player_id) VALUES('unsigned_players',?,?)",
  );
  for (const row of db
    .prepare('SELECT id,role,player,revision FROM unsigned_players ORDER BY id')
    .all()) {
    const original = String(row.id);
    const signed = existing.get(original);
    if (
      signed &&
      signed.role === row.role &&
      canonical(JSON.parse(String(signed.player))) === canonical(JSON.parse(String(row.player)))
    ) {
      db.prepare('UPDATE players SET revision=max(revision,?) WHERE id=?').run(
        row.revision,
        original,
      );
      map.run(original, original);
      continue;
    }
    let id = original;
    if (signed) {
      id = `${original}-unsigned`;
      let suffix = 1;
      while (existing.get(id) || db.prepare('SELECT 1 FROM unsigned_players WHERE id=?').get(id))
        id = `${original}-unsigned-${suffix++}`;
    }
    const profile =
      id === original
        ? String(row.player)
        : JSON.stringify({ ...JSON.parse(String(row.player)), id });
    insert.run(id, row.role, profile, row.revision);
    if (signed) map.run(original, id);
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, field]) => `${JSON.stringify(key)}:${canonical(field)}`)
        .join(',') +
      '}'
    );
  return JSON.stringify(value) ?? 'null';
}

function rebuildInjuries(db: DatabaseSync) {
  db.exec(`CREATE TABLE world_injuries (
    id INTEGER PRIMARY KEY,
    club_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    player_id TEXT NOT NULL REFERENCES players(id),
    originating_game_id TEXT REFERENCES scheduled_games(id),
    after_completed INTEGER NOT NULL CHECK(after_completed>=0),
    games_out INTEGER NOT NULL CHECK(games_out>0)
  ) STRICT;
  INSERT INTO world_injuries SELECT * FROM club_injuries;
  DROP TABLE club_injuries;
  ALTER TABLE world_injuries RENAME TO player_injuries;
  CREATE INDEX club_injuries_by_club ON player_injuries(club_id);
  CREATE INDEX club_injuries_by_player ON player_injuries(player_id);`);
}
