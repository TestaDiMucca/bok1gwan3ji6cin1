import type { DatabaseSync } from 'node:sqlite';
import type { ClubInjury } from '#models/league/league';
import type { GameInjury } from '#models/game-result';
import { displayPlayerName } from '#server/players/display-name';
import { inTransaction } from '#server/storage/database';
import type { WriteStatement } from '#server/storage/write-queue';

const clubGames = '(g.home_team_id=? OR g.away_team_id=?)';
const completedQuery = `SELECT count(*) AS total FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id WHERE ${clubGames}`;

function completedGames(database: DatabaseSync, clubId: string) {
  return Number(database.prepare(completedQuery).get(clubId, clubId)?.total);
}

export function simulatedInjuryWrite(
  gameId: string,
  { side, playerId, gamesOut }: GameInjury,
): WriteStatement {
  return {
    sql: `WITH club AS (
      SELECT CASE ? WHEN 'away' THEN away_team_id ELSE home_team_id END AS id
      FROM scheduled_games WHERE id=?
    )
    INSERT INTO club_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
    SELECT club.id,p.id,?,
      (SELECT count(*) FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
        WHERE g.home_team_id=club.id OR g.away_team_id=club.id)
        + NOT EXISTS (SELECT 1 FROM league_game_results WHERE game_id=?),
      ?
    FROM club JOIN roster_players p ON p.team_id=club.id AND p.id=?
    WHERE NOT EXISTS (SELECT 1 FROM club_injuries i WHERE i.originating_game_id=? AND i.player_id=p.id)`,
    values: [side, gameId, gameId, gameId, gamesOut, playerId, gameId],
  };
}

export function readInjuredList(database: DatabaseSync, clubId: string): ClubInjury[] {
  const rows = database
    .prepare(
      `
    WITH completed AS (${completedQuery})
    SELECT p.player, max(i.after_completed+i.games_out-completed.total
      - (i.originating_game_id IS NOT NULL AND r.game_id IS NULL)) AS gamesRemaining
    FROM club_injuries i JOIN roster_players p ON p.id=i.player_id AND p.team_id=i.club_id
    LEFT JOIN league_game_results r ON r.game_id=i.originating_game_id
    CROSS JOIN completed
    WHERE i.club_id=? AND p.retired=0 GROUP BY i.player_id HAVING gamesRemaining>0 ORDER BY i.player_id
  `,
    )
    .all(clubId, clubId, clubId) as { player: string; gamesRemaining: number }[];
  return rows.map(({ player, gamesRemaining }) => {
    const { id, firstName, lastName, name } = displayPlayerName(JSON.parse(player) as ClubInjury);
    return { id, firstName, lastName, name, gamesRemaining };
  });
}

export function placeOnInjuredList(database: DatabaseSync, playerId: string, games: number) {
  if (!Number.isSafeInteger(games) || games < 1)
    throw new Error('Games missed must be a positive whole number.');
  return inTransaction(database, () => {
    const clubId = database
      .prepare('SELECT team_id FROM roster_players WHERE id=? AND retired=0')
      .get(playerId)?.team_id;
    if (typeof clubId !== 'string') throw new Error('Choose an active club player.');
    if (readInjuredList(database, clubId).some(({ id }) => id === playerId))
      throw new Error('This player is already on the Injured List.');
    const live = database
      .prepare(
        `
      SELECT g.id FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id WHERE ${clubGames} AND r.status='live'
    `,
      )
      .all(clubId, clubId);
    const after = completedGames(database, clubId) + live.length;
    database
      .prepare(
        'INSERT INTO club_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES (?,?,?,?,?)',
      )
      .run(clubId, playerId, live.at(0)?.id ?? null, after, games);
  });
}
