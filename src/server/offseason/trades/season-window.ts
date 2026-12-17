import type { DatabaseSync } from 'node:sqlite';

/** Count each club's own regular schedule, including shared interleague games. */
export function regularTradeWindow(db: DatabaseSync, teamId: string, seasonId: string) {
  const row = db
    .prepare(
      `SELECT s.classification,s.seed,s.schedule_published,l.competition_kind,l.archived,
    EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number
      AND n.schedule_published=1) AS superseded,
    EXISTS(SELECT 1 FROM season_playoffs p WHERE p.season_id=s.id AND p.champion_team_id IS NOT NULL) AS finished,
    (SELECT count(*) FROM scheduled_games g WHERE g.phase='regular' AND
      ((g.season_id=s.id AND g.home_team_id=c.team_id) OR
       (coalesce(g.away_season_id,g.season_id)=s.id AND g.away_team_id=c.team_id))) AS scheduled,
    (SELECT count(*) FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
      WHERE g.phase='regular' AND ((g.season_id=s.id AND g.home_team_id=c.team_id) OR
       (coalesce(g.away_season_id,g.season_id)=s.id AND g.away_team_id=c.team_id))) AS completed
    FROM season_clubs c JOIN seasons s ON s.id=c.season_id JOIN leagues l ON l.id=s.league_id
    WHERE c.team_id=? AND c.season_id=?`,
    )
    .get(teamId, seasonId);
  if (
    !row ||
    !row.schedule_published ||
    row.competition_kind !== 'ordinary' ||
    row.archived ||
    row.superseded ||
    row.finished
  )
    return undefined;
  const scheduled = Number(row.scheduled),
    completed = Number(row.completed);
  if (!scheduled || 4 * completed >= 3 * scheduled) return undefined;
  return {
    classification: String(row.classification),
    seed: Number(row.seed),
    completed,
    scheduled,
  };
}
