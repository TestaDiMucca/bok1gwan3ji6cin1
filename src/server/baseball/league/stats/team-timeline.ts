import type { DatabaseSync } from 'node:sqlite';
import { readSeasonClubBranding } from '#server/baseball/league/history/season-branding';

export function readTeamTimeline(
  db: DatabaseSync,
  league: string,
  team: string,
  number: number,
  phase: 'regular' | 'postseason',
) {
  const season = db
    .prepare(
      `SELECT s.id FROM seasons s JOIN season_clubs c ON c.season_id=s.id
    JOIN leagues l ON l.id=s.league_id AND l.competition_kind='ordinary'
    WHERE s.league_id=? AND c.team_id=? AND s.number=?`,
    )
    .get(league, team, number);
  if (!season) return null;
  const rows = db
    .prepare(
      `SELECT g.id,g.slate,g.calendar_slot,g.home_team_id,g.away_team_id,g.season_id,g.away_season_id,
      h.name AS homeName,a.name AS awayName,h.abbreviation AS homeAbbreviation,a.abbreviation AS awayAbbreviation,
      r.home_runs,r.away_runs
    FROM season_schedule g JOIN decided_league_games r ON r.game_id=g.id
    JOIN teams h ON h.id=g.home_team_id JOIN teams a ON a.id=g.away_team_id
    WHERE g.phase=? AND g.calendar_season_id=? AND (g.home_team_id=? OR g.away_team_id=?)
      AND r.winner IS NOT NULL ORDER BY g.slate,g.calendar_slot,g.id LIMIT 2000`,
    )
    .all(phase, season.id, team, team);
  let scored = 0,
    allowed = 0;
  const opponents = new Map<string, ReturnType<typeof readSeasonClubBranding>>();
  return rows.map((row, i) => {
    const home = row.home_team_id === team;
    const opponentId = String(home ? row.away_team_id : row.home_team_id);
    const opponentSeason = String(home ? (row.away_season_id ?? row.season_id) : row.season_id);
    const key = JSON.stringify([opponentSeason, opponentId]);
    if (!opponents.has(key))
      opponents.set(key, readSeasonClubBranding(db, opponentSeason, opponentId));
    const opponent = {
      ...opponents.get(key),
      id: opponentId,
      name: String(home ? row.awayName : row.homeName),
      abbreviation: String(home ? row.awayAbbreviation : row.homeAbbreviation),
    };
    scored += Number(home ? row.home_runs : row.away_runs);
    allowed += Number(home ? row.away_runs : row.home_runs);
    const margin =
      Number(home ? row.home_runs : row.away_runs) - Number(home ? row.away_runs : row.home_runs);
    return { game: i + 1, scored, allowed, margin, opponent };
  });
}

export function readLeagueWinTimeline(db: DatabaseSync, seasonId: string) {
  const games = db
    .prepare(
      `SELECT g.home_team_id,g.away_team_id,g.slate,g.calendar_slot,g.id,r.winner,
    g.season_id,g.away_season_id FROM season_schedule g JOIN decided_league_games r ON r.game_id=g.id
    WHERE g.phase='regular' AND g.calendar_season_id=? AND r.winner IS NOT NULL
    ORDER BY g.slate,g.calendar_slot,g.id`,
    )
    .all(seasonId);
  const wins = new Map<string, number>();
  const gamesPlayed = new Map<string, number>();
  return games.flatMap((game) => {
    const points: { teamId: string; game: number; wins: number }[] = [];
    for (const side of ['home', 'away'] as const) {
      if ((side === 'home' ? game.season_id : (game.away_season_id ?? game.season_id)) !== seasonId)
        continue;
      const id = String(side === 'home' ? game.home_team_id : game.away_team_id);
      const previous = wins.get(id) ?? 0;
      const total = previous + Number(game.winner === side);
      wins.set(id, total);
      points.push({ teamId: id, game: pointsPlayed(id), wins: total });
    }
    return points;
  });

  function pointsPlayed(id: string) {
    const played = gamesPlayed.get(id) ?? 0;
    gamesPlayed.set(id, played + 1);
    return played + 1;
  }
}
