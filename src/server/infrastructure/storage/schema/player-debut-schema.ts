const appearances = (filter: string) => `WITH sides AS (
  SELECT r.game_id, g.slate, g.home_team_id AS team_id, g.season_id AS season_id,
    coalesce(g.scheduled_at,s.started_at,s.published_at,r.completed_at) AS order_at,
    json_extract(r.box_score,'$.home') AS box, json_extract(run.inputs,'$.fixture.home') AS fixture, 'home' AS side
  FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
  JOIN seasons s ON s.id=g.season_id JOIN league_game_runs run ON run.game_id=g.id
  WHERE r.counts_stats=1 AND s.classification='sun' ${filter}
  UNION ALL
  SELECT r.game_id, g.slate, g.away_team_id, coalesce(g.away_season_id,g.season_id),
    coalesce(g.scheduled_at,s.started_at,s.published_at,r.completed_at),
    json_extract(r.box_score,'$.away'), json_extract(run.inputs,'$.fixture.away'), 'away'
  FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
  JOIN seasons s ON s.id=coalesce(g.away_season_id,g.season_id) JOIN league_game_runs run ON run.game_id=g.id
  WHERE r.counts_stats=1 AND s.classification='sun' ${filter}
), appearances AS (
  SELECT s.*, b.value ->> '$.playerId' AS player_id FROM sides s, json_each(s.box,'$.batting') b
  WHERE coalesce(json_extract(s.box,'$.details.batting.' || json_quote(b.value ->> '$.playerId') || '.plateAppearances'),0)>0
     OR coalesce(b.value ->> '$.atBats',0)>0 OR coalesce(b.value ->> '$.walks',0)>0 OR coalesce(b.value ->> '$.runs',0)>0
     OR coalesce(json_extract(s.box,'$.details.batting.' || json_quote(b.value ->> '$.playerId') || '.stolenBases'),0)>0
     OR coalesce(json_extract(s.box,'$.details.batting.' || json_quote(b.value ->> '$.playerId') || '.caughtStealing'),0)>0
  UNION ALL
  SELECT s.*, f.value ->> '$.playerId' FROM sides s, json_each(s.box,'$.fielding') f
  UNION ALL
  SELECT s.*, p.value ->> '$.playerId' FROM sides s, json_each(s.box,'$.pitchingAppearances') p
  WHERE coalesce(p.value ->> '$.pitches',0)>0 OR coalesce(p.value ->> '$.outs',0)>0
     OR coalesce(p.value ->> '$.details.battersFaced',0)>0 OR coalesce(p.value ->> '$.details.balks',0)>0
     OR coalesce(p.value ->> '$.details.pickoffs',0)>0
  UNION ALL
  SELECT s.*, b.value ->> '$.playerId' FROM sides s, json_each(s.box,'$.battingOrder') b
  WHERE EXISTS (SELECT 1 FROM json_each(b.value,'$.roles') role WHERE role.value='PR')
  UNION ALL
  SELECT s.*, s.fixture ->> '$.startingPitcher.id' FROM sides s
  WHERE json_type(s.box,'$.pitchingAppearances') IS NULL AND coalesce(s.box ->> '$.pitching.pitches',0)>0
  UNION ALL
  SELECT s.*, e.event ->> '$.batterId' FROM sides s JOIN league_game_events e ON e.game_id=s.game_id
  WHERE e.event ->> '$.batting'=s.side AND json_type(e.event,'$.pitch')='object'
  UNION ALL
  SELECT s.*, change.value ->> '$.incomingId' FROM sides s
  JOIN league_game_events e ON e.game_id=s.game_id, json_each(e.event,'$.substitutions') change
  WHERE change.value ->> '$.team'=s.side
)
SELECT DISTINCT player_id,game_id,team_id,season_id,order_at,slate FROM appearances
WHERE player_id IS NOT NULL AND EXISTS (SELECT 1 FROM players p WHERE p.id=player_id)`;

/** Store the first evidenced Sun appearance in the game-result transaction. */
export const playerDebutSchema = `
CREATE TABLE player_sun_debuts (
  player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES league_game_results(game_id) ON DELETE CASCADE,
  team_id TEXT NOT NULL REFERENCES teams(id),
  season_id TEXT NOT NULL REFERENCES seasons(id),
  order_at INTEGER NOT NULL,
  slate INTEGER NOT NULL
) STRICT;
INSERT INTO player_sun_debuts(player_id,game_id,team_id,season_id,order_at,slate)
${appearances('')}
ORDER BY order_at,slate,game_id ON CONFLICT(player_id) DO NOTHING;
CREATE TRIGGER record_sun_debut AFTER INSERT ON league_game_results BEGIN
  INSERT INTO player_sun_debuts(player_id,game_id,team_id,season_id,order_at,slate)
  ${appearances('AND r.game_id=NEW.game_id')}
  ON CONFLICT(player_id) DO UPDATE SET game_id=excluded.game_id,team_id=excluded.team_id,
    season_id=excluded.season_id,order_at=excluded.order_at,slate=excluded.slate
  WHERE (excluded.order_at,excluded.slate,excluded.game_id) <
        (player_sun_debuts.order_at,player_sun_debuts.slate,player_sun_debuts.game_id);
END;
`;
