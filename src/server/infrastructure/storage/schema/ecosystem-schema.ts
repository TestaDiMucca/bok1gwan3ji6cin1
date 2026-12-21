export const ecosystemSchema = `
  ALTER TABLE leagues ADD COLUMN ecosystem TEXT NOT NULL DEFAULT 'men' CHECK(ecosystem IN ('men','women','open'));
  ALTER TABLE seasons ADD COLUMN ecosystem TEXT NOT NULL DEFAULT 'men' CHECK(ecosystem IN ('men','women','open'));
  ALTER TABLE scrub_settings ADD COLUMN ecosystem TEXT NOT NULL DEFAULT 'men' CHECK(ecosystem IN ('men','women','open'));
  CREATE TABLE player_ecosystems (
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    ecosystem TEXT NOT NULL CHECK(ecosystem IN ('men','women','open')),
    PRIMARY KEY(player_id,ecosystem)
  ) STRICT;
  CREATE INDEX player_ecosystems_by_destination ON player_ecosystems(ecosystem,player_id);
  INSERT INTO player_ecosystems SELECT id,'men' FROM players;
  CREATE TRIGGER default_player_ecosystem AFTER INSERT ON players
  BEGIN INSERT INTO player_ecosystems VALUES(NEW.id,'men'); END;
  CREATE VIEW team_ecosystems AS
    WITH RECURSIVE roots(team_id,ancestor,path) AS (
      SELECT id,id,'/' || id || '/' FROM teams
      UNION ALL
      SELECT r.team_id,f.parent_team_id,r.path || f.parent_team_id || '/'
      FROM roots r JOIN club_farm_links f ON f.farm_team_id=r.ancestor
      WHERE (f.active=1 OR f.kind='automatic') AND instr(r.path,'/' || f.parent_team_id || '/')=0
    )
    SELECT r.team_id,l.id AS league_id,coalesce(
      (SELECT CASE WHEN p.champion_team_id IS NULL THEN s.ecosystem ELSE l.ecosystem END
       FROM seasons s LEFT JOIN season_playoffs p ON p.season_id=s.id
       WHERE s.league_id=l.id AND s.schedule_published=1 ORDER BY s.number DESC LIMIT 1),
      l.ecosystem) AS ecosystem FROM roots r
    JOIN teams t ON t.id=r.ancestor JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
    WHERE NOT EXISTS(SELECT 1 FROM club_farm_links f WHERE f.farm_team_id=r.ancestor AND (f.active=1 OR f.kind='automatic'));
  CREATE TRIGGER eligible_player_membership BEFORE INSERT ON player_memberships
  WHEN NEW.ended_at IS NULL AND NOT EXISTS(
    SELECT 1 FROM team_ecosystems t JOIN player_ecosystems p ON p.ecosystem=t.ecosystem
    WHERE t.team_id=NEW.team_id AND p.player_id=NEW.player_id)
  BEGIN SELECT RAISE(ABORT,'Player is not eligible for this ecosystem'); END;
  CREATE TRIGGER eligible_player_membership_update BEFORE UPDATE OF team_id,player_id,ended_at ON player_memberships
  WHEN NEW.ended_at IS NULL AND NOT EXISTS(
    SELECT 1 FROM team_ecosystems t JOIN player_ecosystems p ON p.ecosystem=t.ecosystem
    WHERE t.team_id=NEW.team_id AND p.player_id=NEW.player_id)
  BEGIN SELECT RAISE(ABORT,'Player is not eligible for this ecosystem'); END;
  CREATE TRIGGER retain_assigned_ecosystem BEFORE DELETE ON player_ecosystems
  WHEN EXISTS(SELECT 1 FROM player_memberships m JOIN team_ecosystems t ON t.team_id=m.team_id
    WHERE m.player_id=OLD.player_id AND m.ended_at IS NULL AND t.ecosystem=OLD.ecosystem)
  BEGIN SELECT RAISE(ABORT,'An active assignment requires this ecosystem'); END;
  CREATE TABLE shared_competitions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ecosystem_a TEXT NOT NULL CHECK(ecosystem_a IN ('men','women','open')),
    ecosystem_b TEXT NOT NULL CHECK(ecosystem_b IN ('men','women','open') AND ecosystem_b<>ecosystem_a),
    active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  ALTER TABLE seasons ADD COLUMN shared_competition_id TEXT REFERENCES shared_competitions(id);
  CREATE INDEX seasons_by_ecosystem ON seasons(ecosystem,league_id,number);
  CREATE TABLE league_presidents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    portrait TEXT NOT NULL CHECK(json_valid(portrait)),
    approach TEXT NOT NULL CHECK(approach IN ('traditional','growth','balance','experimental')),
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE league_president_appointments (
    league_id TEXT PRIMARY KEY REFERENCES leagues(id) ON DELETE CASCADE,
    president_id TEXT NOT NULL UNIQUE REFERENCES league_presidents(id),
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE league_governance (
    league_id TEXT PRIMARY KEY REFERENCES leagues(id) ON DELETE CASCADE,
    policy TEXT NOT NULL CHECK(json_valid(policy)),
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE league_decisions (
    id TEXT PRIMARY KEY,
    league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    target_number INTEGER NOT NULL CHECK(target_number>0),
    president_id TEXT NOT NULL REFERENCES league_presidents(id),
    category TEXT NOT NULL CHECK(category IN ('rules','funding','sponsorship')),
    subject TEXT NOT NULL DEFAULT '',
    policy_version TEXT NOT NULL,
    evidence TEXT NOT NULL CHECK(json_valid(evidence)),
    proposal TEXT NOT NULL CHECK(json_valid(proposal)),
    status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','expired','superseded','applied')),
    approver TEXT,
    receipt TEXT CHECK(receipt IS NULL OR json_valid(receipt)),
    revision INTEGER NOT NULL DEFAULT 0,
    UNIQUE(league_id,target_number,category,subject)
  ) STRICT;
  CREATE INDEX league_decisions_pending ON league_decisions(league_id,target_number,status);
  CREATE TABLE league_decision_versions (
    decision_id TEXT NOT NULL REFERENCES league_decisions(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    proposal TEXT NOT NULL CHECK(json_valid(proposal)),
    status TEXT NOT NULL,
    approver TEXT,
    replaced_by TEXT NOT NULL,
    PRIMARY KEY(decision_id,revision)
  ) STRICT;
  CREATE TABLE league_funding_proposals (
    league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    target_number INTEGER NOT NULL,
    decision_id TEXT NOT NULL REFERENCES league_decisions(id) ON DELETE CASCADE,
    snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
    PRIMARY KEY(league_id,target_number)
  ) STRICT;
  ALTER TABLE club_season_allocations ADD COLUMN automatic_base INTEGER;
  ALTER TABLE club_season_allocations ADD COLUMN president_adjustment INTEGER NOT NULL DEFAULT 0;
`;
