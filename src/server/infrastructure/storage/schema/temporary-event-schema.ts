export const temporaryEventSchema = `
  CREATE TABLE temporary_events (
    id TEXT PRIMARY KEY,
    owner_type TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    subject_type TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    metadata TEXT NOT NULL CHECK(json_valid(metadata) AND json_type(metadata)='object'),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL CHECK(expires_at > created_at)
  ) STRICT;
  CREATE INDEX temporary_events_expiry_idx ON temporary_events(expires_at);
  CREATE INDEX temporary_events_owner_subject_idx
    ON temporary_events(owner_type,owner_id,subject_type,subject_id,event_type,expires_at);

  CREATE TRIGGER player_injury_temporary_event AFTER INSERT ON player_injuries
  WHEN NEW.club_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM player_memberships
    WHERE player_id=NEW.player_id AND team_id=NEW.club_id AND ended_at IS NULL
  )
  BEGIN
    DELETE FROM temporary_events
    WHERE owner_type='team' AND owner_id=NEW.club_id
      AND subject_type='player' AND subject_id=NEW.player_id
      AND event_type='roster-move';
    INSERT INTO temporary_events(
      id,owner_type,owner_id,subject_type,subject_id,event_type,metadata,created_at,expires_at
    )
    SELECT lower(hex(randomblob(16))),'team',NEW.club_id,'player',NEW.player_id,'roster-move',
      json_object(
        'direction','down',
        'fromSection',CASE
          WHEN m.role='batter' AND m.slot<=9 THEN 'lineup'
          WHEN m.role='batter' THEN 'bench'
          WHEN m.slot<=5 THEN 'rotation'
          ELSE 'bullpen'
        END,
        'toSection','injuredList',
        'move','injuredList'
      ),
      CAST(strftime('%s','now') AS INTEGER)*1000,
      (CAST(strftime('%s','now') AS INTEGER)+86400)*1000
    FROM player_memberships m
    WHERE m.player_id=NEW.player_id AND m.team_id=NEW.club_id AND m.ended_at IS NULL;
  END;
`;
