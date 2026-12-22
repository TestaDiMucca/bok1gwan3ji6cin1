import type { DatabaseSync } from 'node:sqlite';
import { ensureUmpirePool } from '#server/baseball/umpires/crews';

export function umpireSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE umpire_crews (
      id TEXT PRIMARY KEY, league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
      chief TEXT NOT NULL, portrait TEXT NOT NULL CHECK(json_valid(portrait)),
      quality REAL NOT NULL CHECK(quality BETWEEN 0 AND 1),
      zone TEXT NOT NULL CHECK(json_valid(zone)), revision INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX umpire_crews_league ON umpire_crews(league_id,id);
    CREATE TABLE umpire_overrides (
      game_id TEXT PRIMARY KEY REFERENCES scheduled_games(id) ON DELETE CASCADE,
      crew_id TEXT NOT NULL REFERENCES umpire_crews(id)
    ) STRICT;
    CREATE TABLE umpire_round_pools (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE, round TEXT NOT NULL,
      crews TEXT NOT NULL CHECK(json_valid(crews)), PRIMARY KEY(season_id,round)
    ) STRICT;
    CREATE TABLE umpire_assignments (
      game_id TEXT PRIMARY KEY REFERENCES scheduled_games(id) ON DELETE CASCADE,
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE, slate INTEGER NOT NULL,
      crew_id TEXT NOT NULL REFERENCES umpire_crews(id), policy TEXT NOT NULL CHECK(json_valid(policy)),
      started_at INTEGER NOT NULL, ended_at INTEGER
    ) STRICT;
    CREATE UNIQUE INDEX umpire_active_crew ON umpire_assignments(crew_id) WHERE ended_at IS NULL;
    CREATE UNIQUE INDEX umpire_slate_crew ON umpire_assignments(season_id,slate,crew_id);
    CREATE TABLE umpire_game_audits (
      game_id TEXT PRIMARY KEY REFERENCES scheduled_games(id) ON DELETE CASCADE,
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      crew_id TEXT REFERENCES umpire_crews(id), chief TEXT NOT NULL, phase TEXT NOT NULL,
      completed_at INTEGER NOT NULL, scorecard TEXT NOT NULL CHECK(json_valid(scorecard)),
      zone_evidence TEXT NOT NULL CHECK(json_valid(zone_evidence)),
      calls TEXT NOT NULL CHECK(json_valid(calls))
    ) STRICT;
    CREATE INDEX umpire_audits_season ON umpire_game_audits(season_id,phase,crew_id,completed_at);
    CREATE INDEX umpire_audits_observed ON umpire_game_audits(crew_id,completed_at DESC,game_id DESC);
    CREATE TRIGGER umpire_start AFTER INSERT ON league_game_runs
    WHEN json_extract(NEW.inputs,'$.fixture.umpire.version')=1
    BEGIN
      INSERT INTO umpire_round_pools(season_id,round,crews)
      SELECT g.season_id,json_extract(NEW.inputs,'$.fixture.umpire.postseason.round'),
        json_extract(NEW.inputs,'$.fixture.umpire.postseason.crews')
      FROM scheduled_games g WHERE g.id=NEW.game_id
        AND json_extract(NEW.inputs,'$.fixture.umpire.postseason.round') IS NOT NULL
      ON CONFLICT(season_id,round) DO NOTHING;
      INSERT INTO umpire_assignments(game_id,season_id,slate,crew_id,policy,started_at,ended_at)
      SELECT g.id,g.season_id,g.slate,json_extract(NEW.inputs,'$.fixture.umpire.crewId'),
        json_extract(NEW.inputs,'$.fixture.umpire'),CAST(unixepoch('subsec')*1000 AS INTEGER),
        CASE WHEN NEW.status='final' THEN CAST(unixepoch('subsec')*1000 AS INTEGER) END
      FROM scheduled_games g WHERE g.id=NEW.game_id
        AND json_extract(NEW.inputs,'$.fixture.umpire.crewId') IS NOT NULL;
    END;
    CREATE TRIGGER umpire_finish AFTER UPDATE OF status ON league_game_runs
    WHEN NEW.status='final'
    BEGIN UPDATE umpire_assignments SET ended_at=coalesce(ended_at,CAST(unixepoch('subsec')*1000 AS INTEGER))
      WHERE game_id=NEW.game_id; END;
    CREATE TRIGGER umpire_result AFTER INSERT ON league_game_results
    BEGIN UPDATE umpire_assignments SET ended_at=coalesce(ended_at,NEW.completed_at)
      WHERE game_id=NEW.game_id; END;
    CREATE TRIGGER umpire_reset AFTER DELETE ON league_game_runs
    BEGIN
      DELETE FROM umpire_game_audits WHERE game_id=OLD.game_id;
      DELETE FROM umpire_assignments WHERE game_id=OLD.game_id;
    END;
  `);
  for (const { id } of db.prepare('SELECT id FROM leagues').all()) ensureUmpirePool(db, String(id));
}
