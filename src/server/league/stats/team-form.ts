import type { DatabaseSync } from 'node:sqlite';
import type { TeamSeasonForm } from '#models/league/league-stats';

export function readTeamForm(database: DatabaseSync, seasonId: string): TeamSeasonForm[] {
  const rows = database
    .prepare(
      `
    WITH selected(id) AS (VALUES (?)), finals AS (
      SELECT g.*, r.away_runs, r.home_runs, r.winner,
             CASE WHEN r.counts_stats=1 THEN coalesce(f.box_score ->> '$.away.details.pitching.earnedRuns', r.home_runs) ELSE 0 END AS awayEarned,
             CASE WHEN r.counts_stats=1 THEN coalesce(f.box_score ->> '$.home.details.pitching.earnedRuns', r.away_runs) ELSE 0 END AS homeEarned
      FROM season_schedule g
      JOIN league_game_results f ON f.game_id=g.id JOIN decided_league_games r ON r.game_id=g.id
      WHERE g.calendar_season_id = (SELECT id FROM selected) AND g.phase='regular' AND r.winner IS NOT NULL
    ), results AS (
      SELECT away_team_id AS teamId, winner='away' AS won, away_runs-home_runs AS differential, awayEarned AS earned, slate, calendar_slot, id
      FROM finals WHERE coalesce(away_season_id, season_id) = (SELECT id FROM selected)
      UNION ALL
      SELECT home_team_id, winner='home', home_runs-away_runs, homeEarned, slate, calendar_slot, id FROM finals WHERE season_id = (SELECT id FROM selected)
    ), ranked AS (
      SELECT *, row_number() OVER byClub AS recent, first_value(won) OVER byClub AS latest
      FROM results WINDOW byClub AS (PARTITION BY teamId ORDER BY slate DESC, calendar_slot DESC, id DESC)
    )
    SELECT teamId, sum(won) AS wins, count(*)-sum(won) AS losses, sum(differential) AS runDifferential,
      sum(recent<=10 AND won) AS lastTenWins, sum(recent<=10 AND NOT won) AS lastTenLosses, max(latest) AS winning,
      coalesce(min(CASE WHEN won<>latest THEN recent END),count(*)+1)-1 AS streak, sum(earned) AS earnedRuns
    FROM ranked GROUP BY teamId
  `,
    )
    .all(seasonId);
  return rows.map((row) => ({
    teamId: String(row.teamId),
    wins: Number(row.wins),
    losses: Number(row.losses),
    runDifferential: Number(row.runDifferential),
    lastTen: { wins: Number(row.lastTenWins), losses: Number(row.lastTenLosses) },
    streak: { winning: Boolean(row.winning), games: Number(row.streak) },
    earnedRuns: Number(row.earnedRuns),
  }));
}
