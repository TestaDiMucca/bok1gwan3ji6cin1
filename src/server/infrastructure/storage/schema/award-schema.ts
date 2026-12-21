import type { DatabaseSync } from 'node:sqlite';

const rosterTrackingTriggers = `
  CREATE TRIGGER award_track_season AFTER INSERT ON seasons BEGIN
    INSERT INTO award_roster_tracking(season_id,complete) VALUES(NEW.id,1);
  END;
  CREATE TRIGGER award_track_club AFTER INSERT ON season_clubs
  WHEN (SELECT schedule_published FROM seasons WHERE id=NEW.season_id)=1
    AND EXISTS(SELECT 1 FROM award_roster_tracking WHERE season_id=NEW.season_id AND closed=0) BEGIN
    INSERT OR IGNORE INTO award_roster_members SELECT NEW.season_id,team_id,player_id
      FROM player_memberships WHERE team_id=NEW.team_id AND ended_at IS NULL;
  END;
  CREATE TRIGGER award_track_assignment AFTER INSERT ON player_memberships BEGIN
    INSERT OR IGNORE INTO award_roster_members
      SELECT s.id,NEW.team_id,NEW.player_id FROM season_clubs c JOIN seasons s ON s.id=c.season_id
      JOIN leagues l ON l.id=s.league_id
      WHERE c.team_id=NEW.team_id AND s.schedule_published=1 AND l.competition_kind='ordinary'
      AND EXISTS(SELECT 1 FROM award_roster_tracking t WHERE t.season_id=s.id AND t.closed=0)
      AND NOT EXISTS(SELECT 1 FROM season_playoffs p WHERE p.season_id=s.id AND p.champion_team_id IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1);
  END;
`;

const newPlayerTracking = `
  CREATE TABLE IF NOT EXISTS award_new_players (
    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE
  ) STRICT;
  CREATE TRIGGER IF NOT EXISTS award_track_new_player AFTER INSERT ON players BEGIN
    INSERT INTO award_new_players VALUES(NEW.id);
  END;
`;

export const awardSchema = `
  ALTER TABLE offseason_tick_players ADD COLUMN award_effect TEXT CHECK(award_effect IS NULL OR json_valid(award_effect));
  ${newPlayerTracking}
  CREATE TABLE award_roster_tracking (
    season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE,
    complete INTEGER NOT NULL CHECK(complete IN (0,1)),
    closed INTEGER NOT NULL DEFAULT 0 CHECK(closed IN (0,1))
  ) STRICT;
  INSERT INTO award_roster_tracking(season_id,complete,closed) SELECT s.id,0,
    EXISTS(SELECT 1 FROM season_playoffs p WHERE p.season_id=s.id AND p.champion_team_id IS NOT NULL) FROM seasons s;
  CREATE TABLE award_roster_members (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id),
    player_id TEXT NOT NULL REFERENCES players(id),
    PRIMARY KEY(season_id,team_id,player_id)
  ) STRICT;
  ${rosterTrackingTriggers}
  CREATE TRIGGER award_track_publication AFTER UPDATE OF schedule_published ON seasons
  WHEN OLD.schedule_published=0 AND NEW.schedule_published=1 BEGIN
    INSERT OR IGNORE INTO award_roster_members
      SELECT NEW.id,m.team_id,m.player_id FROM player_memberships m
      JOIN season_clubs c ON c.team_id=m.team_id AND c.season_id=NEW.id
      WHERE m.ended_at IS NULL;
  END;
  CREATE TABLE award_runs (
    season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK(status IN ('pending','blocked','complete')),
    policy TEXT NOT NULL,
    cutoff INTEGER NOT NULL,
    reason TEXT
  ) STRICT;
  INSERT INTO award_runs
    SELECT p.season_id,'complete','legacy-unavailable',0,'Awards were not recorded for this season.'
    FROM season_playoffs p WHERE p.champion_team_id IS NOT NULL;
  CREATE TABLE season_awards (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    slot TEXT NOT NULL,
    recipient_type TEXT CHECK(recipient_type IN ('player','team')),
    recipient_id TEXT,
    context TEXT NOT NULL CHECK(json_valid(context)),
    evidence TEXT NOT NULL CHECK(json_valid(evidence)),
    reason TEXT,
    PRIMARY KEY(season_id,category,slot),
    CHECK((recipient_id IS NULL AND recipient_type IS NULL AND reason IS NOT NULL)
      OR (recipient_id IS NOT NULL AND recipient_type IS NOT NULL AND reason IS NULL))
  ) STRICT;
  CREATE INDEX awards_by_recipient ON season_awards(recipient_type,recipient_id,season_id);
  CREATE TABLE award_modifiers (
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    remaining_innings REAL NOT NULL CHECK(remaining_innings>=0 AND remaining_innings<=9),
    PRIMARY KEY(player_id,season_id)
  ) STRICT;
  CREATE INDEX active_award_modifiers ON award_modifiers(player_id,season_id) WHERE remaining_innings>0;
  CREATE TABLE award_modifier_games (
    game_id TEXT NOT NULL REFERENCES league_game_runs(game_id) ON DELETE CASCADE,
    player_id TEXT NOT NULL,
    season_id TEXT NOT NULL,
    innings REAL NOT NULL CHECK(innings>0),
    PRIMARY KEY(game_id,player_id,season_id),
    FOREIGN KEY(player_id,season_id) REFERENCES award_modifiers(player_id,season_id) ON DELETE CASCADE
  ) STRICT;
`;

/** Upgrade worlds that already applied the first award migration. */
export function upgradeAwardSchema(db: DatabaseSync): void {
  const tracking = db.prepare('PRAGMA table_info(award_roster_tracking)').all();
  if (!tracking.some((column) => column.name === 'closed')) {
    db.exec(`
      ALTER TABLE award_roster_tracking ADD COLUMN closed INTEGER NOT NULL DEFAULT 0 CHECK(closed IN (0,1));
      UPDATE award_roster_tracking SET closed=1
        WHERE season_id IN (SELECT season_id FROM season_playoffs WHERE champion_team_id IS NOT NULL);
    `);
  }
  const tick = db.prepare('PRAGMA table_info(offseason_tick_players)').all();
  if (!tick.some((column) => column.name === 'award_effect'))
    db.exec(
      'ALTER TABLE offseason_tick_players ADD COLUMN award_effect TEXT CHECK(award_effect IS NULL OR json_valid(award_effect))',
    );
  db.exec(`
    ${newPlayerTracking}
    CREATE INDEX IF NOT EXISTS active_award_modifiers ON award_modifiers(player_id,season_id) WHERE remaining_innings>0;
    DROP TRIGGER IF EXISTS award_track_season;
    DROP TRIGGER IF EXISTS award_track_club;
    DROP TRIGGER IF EXISTS award_track_assignment;
    ${rosterTrackingTriggers}
  `);
}
