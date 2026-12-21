import type { DatabaseSync } from 'node:sqlite';
import type { LeagueRules, SeasonPreset } from '#models/league/league';
import { readStoredPlayoffs } from '#server/baseball/league/scheduling/playoff-repository';
import { readPlayoffGames } from '#server/baseball/league/scheduling/schedule-repository';
import { projectPlayoffs } from '#simulation/league/postseason/playoff-bracket';
import { seasonPlayoffFormat } from '#simulation/league/season-format';

/** Close roster history in the final-game transaction, before postgame roster moves. */
export function closeAwardRosterBoundary(db: DatabaseSync, game: string) {
  const season = db
    .prepare(
      `SELECT s.id,s.preset,s.rules FROM scheduled_games g JOIN seasons s ON s.id=g.season_id
    JOIN award_roster_tracking t ON t.season_id=s.id
    WHERE g.id=? AND g.playoff_series='final' AND t.closed=0`,
    )
    .get(game);
  if (!season) return;
  const id = String(season.id);
  const playoffs = readStoredPlayoffs(db, id);
  if (!playoffs) return;
  const format = seasonPlayoffFormat(
    season.preset as SeasonPreset,
    JSON.parse(String(season.rules)) as LeagueRules,
  );
  if (projectPlayoffs(playoffs.seeds, format, readPlayoffGames(db, id)).bracket.champion)
    db.prepare('UPDATE award_roster_tracking SET closed=1 WHERE season_id=?').run(id);
}
