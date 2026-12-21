import type { DatabaseSync } from 'node:sqlite';

export function fieldingOpportunitiesSchema(db: DatabaseSync): void {
  db.exec(`CREATE TABLE stats_fielding_opportunities (
    game_id TEXT NOT NULL REFERENCES league_game_results(game_id) ON DELETE CASCADE,
    play_index INTEGER NOT NULL,
    batting TEXT NOT NULL CHECK(batting IN ('away','home')),
    player_id TEXT NOT NULL,
    position TEXT NOT NULL,
    ball_kind TEXT NOT NULL,
    reference_version INTEGER NOT NULL,
    expected_outs REAL NOT NULL CHECK(expected_outs BETWEEN 0 AND 1),
    actual_out INTEGER NOT NULL CHECK(actual_out IN (0,1)),
    PRIMARY KEY(game_id,play_index,batting)
  ) STRICT;`);
  db.exec(`INSERT INTO stats_fielding_opportunities
    (game_id,play_index,batting,player_id,position,ball_kind,reference_version,expected_outs,actual_out)
    SELECT r.game_id,CAST(p.key AS INTEGER),json_extract(p.value,'$.batting'),
      coalesce(json_extract(p.value,'$.contact.fieldingOpportunity.opportunity.playerId'),json_extract(p.value,'$.contact.fielding.opportunity.playerId')),
      coalesce(json_extract(p.value,'$.contact.fieldingOpportunity.fielder'),json_extract(p.value,'$.contact.fielding.fielder')),json_extract(p.value,'$.contact.kind'),
      coalesce(json_extract(p.value,'$.contact.fieldingOpportunity.opportunity.version'),json_extract(p.value,'$.contact.fielding.opportunity.version')),
      coalesce(json_extract(p.value,'$.contact.fieldingOpportunity.opportunity.expectedOuts'),json_extract(p.value,'$.contact.fielding.opportunity.expectedOuts')),
      EXISTS(SELECT 1 FROM json_each(p.value,'$.defense') d
        WHERE json_extract(d.value,'$.retires')=json_extract(p.value,'$.batterId'))
    FROM league_game_results r JOIN league_game_runs run ON run.game_id=r.game_id,
      json_each(run.snapshot,'$.result.plays') p
    WHERE r.counts_stats=1 AND coalesce(json_extract(p.value,'$.contact.fieldingOpportunity.opportunity.playerId'),json_extract(p.value,'$.contact.fielding.opportunity.playerId')) IS NOT NULL
      AND coalesce(json_extract(p.value,'$.contact.fieldingOpportunity.opportunity.version'),json_extract(p.value,'$.contact.fielding.opportunity.version'))=1`);
}
