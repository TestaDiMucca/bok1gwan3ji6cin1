import type { DatabaseSync } from 'node:sqlite';
import type { TeamSeasonForm } from '#models/league/league-stats';

export function calculateTeamForm(
  database: DatabaseSync,
  seasonId: string,
  teamId?: string,
): TeamSeasonForm[] {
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
        ${teamId ? 'AND (g.away_team_id=? OR g.home_team_id=?)' : ''}
    ), results AS (
      SELECT away_team_id AS teamId, winner='away' AS won, away_runs-home_runs AS differential, awayEarned AS earned, slate, calendar_slot, id
      FROM finals WHERE coalesce(away_season_id, season_id) = (SELECT id FROM selected)
        AND (? IS NULL OR away_team_id=?)
      UNION ALL
      SELECT home_team_id, winner='home', home_runs-away_runs, homeEarned, slate, calendar_slot, id FROM finals WHERE season_id = (SELECT id FROM selected)
        AND (? IS NULL OR home_team_id=?)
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
    .all(
      seasonId,
      ...(teamId ? [teamId, teamId] : []),
      teamId ?? null,
      teamId ?? null,
      teamId ?? null,
      teamId ?? null,
    );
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

export function readTeamForm(db: DatabaseSync, seasonId: string): TeamSeasonForm[] {
  const league = db
    .prepare(
      `SELECT l.competition_kind FROM seasons s
    JOIN leagues l ON l.id=s.league_id WHERE s.id=?`,
    )
    .get(seasonId);
  if (league?.competition_kind === 'farm') return calculateTeamForm(db, seasonId);
  return db
    .prepare('SELECT * FROM stats_team_form WHERE season_id=?')
    .all(seasonId)
    .map(teamFormRow);
}

export function teamFormRow(row: Record<string, unknown>): TeamSeasonForm {
  return {
    teamId: String(row.team_id),
    wins: Number(row.wins),
    losses: Number(row.losses),
    lastTen: { wins: Number(row.last_ten_wins), losses: Number(row.last_ten_losses) },
    streak: { winning: Boolean(row.winning), games: Number(row.streak) },
    runDifferential: Number(row.run_differential),
    earnedRuns: Number(row.earned_runs),
  };
}

export function refreshTeamForm(db: DatabaseSync, seasonId: string, teamId?: string) {
  const rows = calculateTeamForm(db, seasonId, teamId);
  if (teamId)
    db.prepare('DELETE FROM stats_team_form WHERE season_id=? AND team_id=?').run(seasonId, teamId);
  else db.prepare('DELETE FROM stats_team_form WHERE season_id=?').run(seasonId);
  const insert = db.prepare(`INSERT INTO stats_team_form
    (season_id,team_id,wins,losses,last_ten_wins,last_ten_losses,winning,streak,run_differential,earned_runs)
    VALUES(?,?,?,?,?,?,?,?,?,?)`);
  for (const row of rows)
    insert.run(
      seasonId,
      row.teamId,
      row.wins,
      row.losses,
      row.lastTen.wins,
      row.lastTen.losses,
      Number(row.streak.winning),
      row.streak.games,
      row.runDifferential,
      row.earnedRuns ?? 0,
    );
}

export function backfillTeamForm(db: DatabaseSync) {
  const seasons = db
    .prepare(
      `SELECT s.id FROM seasons s JOIN leagues l ON l.id=s.league_id
    WHERE l.competition_kind='ordinary'`,
    )
    .all();
  for (const { id } of seasons) refreshTeamForm(db, String(id));
}
