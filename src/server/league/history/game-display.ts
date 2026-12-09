import { spectatorFixture } from '#server/games/spectator-fixture';
import type { DatabaseSync } from 'node:sqlite';
import { readSeasonClubBranding } from './season-branding.ts';
import { gamePitcher, gamePlayers } from '#helpers/game-players';
import type { PlayerAppearance, PlayerArtwork } from '#models/artwork';
import type { ExhibitionSnapshot, ExhibitionTeam } from '#models/exhibition';
import { displaySnapshotNames } from '#server/players/display-name';

export function displayLeagueGame(
  database: DatabaseSync,
  gameId: string,
  snapshot: ExhibitionSnapshot,
): ExhibitionSnapshot {
  const seasons = database
    .prepare(
      `
    SELECT season_id AS home,coalesce(away_season_id,season_id) AS away FROM scheduled_games WHERE id=?
  `,
    )
    .get(gameId);
  function show(team: ExhibitionTeam, seasonId: unknown) {
    return { ...team, ...readSeasonClubBranding(database, String(seasonId), team.id) };
  }
  const game = displaySnapshotNames(spectatorFixture(snapshot) as ExhibitionSnapshot);
  const away = show(game.away, seasons?.away);
  const home = show(game.home, seasons?.home);
  if (game.status === 'waiting' || game.status === 'failed') return { ...game, away, home };
  const ids =
    game.status === 'playing'
      ? matchupPlayers(game)
      : [...new Set([...gamePlayers(away), ...gamePlayers(home)].map(({ id }) => id))];
  return { ...game, away, home, playerAppearance: readAppearance(database, ids) };
}

function matchupPlayers(game: Extract<ExhibitionSnapshot, { status: 'playing' }>) {
  const { batting, batterId, fielders } = game.position;
  const pitcher = gamePitcher(batting === 'away' ? game.home : game.away, fielders?.P);
  return [batterId ?? null, pitcher.id];
}

function readAppearance(database: DatabaseSync, ids: readonly (string | null)[]) {
  const playerAppearance: Record<string, PlayerAppearance> = {};
  const profile =
    database.prepare(`SELECT id,player -> '$.portrait' AS art, player ->> '$.height' AS height,
    player ->> '$.weight' AS weight FROM club_roster WHERE id IN (${ids.map(() => '?').join(',')})`);
  for (const row of profile.all(...ids)) {
    playerAppearance[String(row.id)] = {
      artwork: row.art ? (JSON.parse(String(row.art)) as PlayerArtwork) : undefined,
      height: typeof row.height === 'number' ? row.height : undefined,
      weight: typeof row.weight === 'number' ? row.weight : undefined,
    };
  }
  return playerAppearance;
}
