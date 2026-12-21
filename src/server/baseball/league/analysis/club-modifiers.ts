import type { DatabaseSync } from 'node:sqlite';
import type { ClubAnalysis } from './pregame.ts';

/** Read the frozen live analysis or the latest completed club review. */
export function readClubModifierForm(db: DatabaseSync, clubId: string, seasonId: string) {
  const live = db
    .prepare(
      `
    SELECT inputs,side FROM (
      SELECT r.inputs,'home' AS side,r.rowid AS sequence FROM scheduled_games g
      JOIN league_game_runs r ON r.game_id=g.id
      WHERE g.home_team_id=$club AND g.season_id=$season AND r.status='live'
      UNION ALL
      SELECT r.inputs,'away',r.rowid FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id
      WHERE g.away_team_id=$club AND coalesce(g.away_season_id,g.season_id)=$season AND r.status='live'
    ) ORDER BY sequence DESC LIMIT 1
  `,
    )
    .get({ $club: clubId, $season: seasonId }) as
    { inputs: string; side: 'home' | 'away' } | undefined;
  if (live) {
    const inputs = JSON.parse(live.inputs) as { analysis?: Record<'home' | 'away', ClubAnalysis> };
    return inputs.analysis?.[live.side];
  }
  const review = db
    .prepare(
      `
    SELECT review FROM game_club_reviews WHERE club_id=? AND season_id=?
    ORDER BY rowid DESC LIMIT 1
  `,
    )
    .get(clubId, seasonId)?.review;
  return review ? (JSON.parse(String(review)) as ClubAnalysis) : undefined;
}

export function readTeamModifiers(db: DatabaseSync, clubId: string) {
  const season = db
    .prepare(
      `
    SELECT s.id FROM season_clubs c JOIN seasons s ON s.id=c.season_id
    WHERE c.team_id=? AND s.schedule_published=1 ORDER BY s.number DESC LIMIT 1
  `,
    )
    .get(clubId);
  return season
    ? (readClubModifierForm(db, clubId, String(season.id))?.subjects.team?.modifiers ?? [])
    : [];
}
