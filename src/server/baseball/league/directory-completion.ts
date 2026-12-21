import type { DatabaseSync } from 'node:sqlite';
import type { LeagueDirectoryCompletion, LeagueRules, SeasonPreset } from '#models/league/league';
import { buildSeededBracket } from '#helpers/bracket/seeded-bracket';
import { seasonPlayoffFormat } from '#simulation/league/season-format';
import { seasonGameCount } from '#server/baseball/league/scheduling/season-game-count';

export function readDirectoryCompletion(
  db: DatabaseSync,
  season: { id: string; preset: SeasonPreset; rules: string; schedulePublished: number },
  state: 'regular' | 'postseason' | 'complete',
  clubs: number,
): LeagueDirectoryCompletion | undefined {
  if (!season.schedulePublished) return undefined;
  if (state === 'complete') return { kind: 'complete' };
  if (state === 'postseason') {
    const format = seasonPlayoffFormat(season.preset, JSON.parse(season.rules) as LeagueRules);
    const size = 'teams' in format ? format.teams : 4;
    const rounds = buildSeededBracket(Array.from({ length: size }, (_, index) => index + 1));
    const latest = db
      .prepare(
        `SELECT playoff_series FROM scheduled_games WHERE season_id=? AND phase='postseason'
         ORDER BY slate DESC LIMIT 1`,
      )
      .get(season.id)?.playoff_series;
    const index = Math.max(
      0,
      rounds.findIndex((round) => round.some(({ id }) => id === latest)),
    );
    return {
      kind: 'postseason',
      completedRounds: index,
      totalRounds: rounds.length,
      round: rounds[index][0].round,
    };
  }
  if (!clubs) return undefined;
  const appearances = Number(
    db
      .prepare(
        `SELECT coalesce(sum(CASE WHEN g.away_season_id IS NULL THEN 2 ELSE 1 END),0) AS n
         FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id
         WHERE g.calendar_season_id=? AND g.phase='regular'`,
      )
      .get(season.id)?.n,
  );
  const total = seasonGameCount(db, season.id, season.preset);
  return { kind: 'regular', played: Math.min(total, Math.round(appearances / clubs)), total };
}

/** Keep the trophy visible while the next season is still waiting to start. */
export function previousSeasonCompleted(
  db: DatabaseSync,
  season: { leagueId: string; number: number; startedAt?: number | null },
): boolean {
  if (season.number <= 1 || season.startedAt != null) return false;
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM seasons s JOIN season_playoffs p ON p.season_id=s.id
         WHERE s.league_id=? AND s.number=? AND p.champion_team_id IS NOT NULL`,
      )
      .get(season.leagueId, season.number - 1),
  );
}
