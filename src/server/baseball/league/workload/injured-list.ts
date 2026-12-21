import type { DatabaseSync } from 'node:sqlite';
import type { ClubInjury } from '#models/league/league';
import type { GameInjury } from '#models/game-result';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { inTransaction } from '#server/infrastructure/storage/database';
import type { WriteStatement } from '#server/infrastructure/storage/write-queue';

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
    INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
    SELECT club.id,p.id,?,
      (SELECT count(*) FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
        WHERE g.home_team_id=club.id OR g.away_team_id=club.id)
        + NOT EXISTS (SELECT 1 FROM league_game_results WHERE game_id=?),
      ?
    FROM club JOIN club_roster p ON p.team_id=club.id AND p.id=?
    WHERE NOT EXISTS (SELECT 1 FROM player_injuries i WHERE i.originating_game_id=? AND i.player_id=p.id)`,
    values: [side, gameId, gameId, gameId, gamesOut, playerId, gameId],
  };
}

const gamesRemaining = `i.after_completed+i.games_out-
  (SELECT count(*) FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id WHERE g.home_team_id=i.club_id)-
  (SELECT count(*) FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id WHERE g.away_team_id=i.club_id)-
  (i.originating_game_id IS NOT NULL AND final.game_id IS NULL)`;

/** Check only the players visible in the current directory page. */
export function readInjuredPlayerIds(database: DatabaseSync, playerIds: readonly string[]) {
  return new Set(
    database
      .prepare(
        `SELECT i.player_id FROM player_injuries i JOIN players p ON p.id=i.player_id
       JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
       LEFT JOIN league_game_results final ON final.game_id=i.originating_game_id
       WHERE i.player_id IN (SELECT value FROM json_each(?)) AND p.retired=0 AND (${gamesRemaining})>0`,
      )
      .all(JSON.stringify(playerIds))
      .map((row) => String(row.player_id)),
  );
}

export function readInjuredList(
  database: DatabaseSync,
  clubId: string,
  publicOnly = false,
): ClubInjury[] {
  const rows = database
    .prepare(
      `
    SELECT p.player,max(${gamesRemaining}) AS gamesRemaining
    FROM player_injuries i JOIN players p ON p.id=i.player_id
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    LEFT JOIN league_game_results final ON final.game_id=i.originating_game_id
    WHERE m.team_id=? AND p.retired=0 ${publicOnly ? 'AND p.public_known=1' : ''} GROUP BY p.id HAVING gamesRemaining>0 ORDER BY p.id
  `,
    )
    .all(clubId) as { player: string; gamesRemaining: number }[];
  return rows.map(({ player, gamesRemaining }) => {
    const { id, firstName, lastName, name, position, secondaryPositions } = displayPlayerName(
      JSON.parse(player) as ClubInjury,
    );
    return {
      id,
      firstName,
      lastName,
      name,
      position: position ?? 'P',
      secondaryPositions,
      gamesRemaining,
    };
  });
}

export function placeOnInjuredList(database: DatabaseSync, playerId: string, games: number) {
  if (!Number.isSafeInteger(games) || games < 1)
    throw new Error('Games missed must be a positive whole number.');
  return inTransaction(database, () => {
    const clubId = database
      .prepare('SELECT team_id FROM club_roster WHERE id=? AND retired=0')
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
        'INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES (?,?,?,?,?)',
      )
      .run(clubId, playerId, live.at(0)?.id ?? null, after, games);
  });
}
