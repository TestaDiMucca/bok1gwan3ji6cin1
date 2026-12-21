import { spectatorSnapshot } from '#server/baseball/simulation/games/spectator-fixture';
import type { DatabaseSync } from 'node:sqlite';
import { readSeasonClubBranding } from './season-branding.ts';
import { gamePitcher, gamePlayers } from '#helpers/game-players';
import type { PlayerAppearance, PlayerArtwork } from '#models/artwork';
import type { ExhibitionSnapshot, ExhibitionTeam } from '#models/exhibition';
import { displaySnapshotNames } from '#server/baseball/players/display-name';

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
  const game = displaySnapshotNames(spectatorSnapshot(snapshot));
  const away = show(game.away, seasons?.away);
  const home = show(game.home, seasons?.home);
  if (game.status === 'waiting' || game.status === 'failed') return { ...game, away, home };
  const ids =
    game.status === 'playing'
      ? visiblePlayers(game)
      : [...new Set([...gamePlayers(away), ...gamePlayers(home)].map(({ id }) => id))];
  return { ...game, away, home, playerAppearance: readAppearance(database, ids) };
}

function visiblePlayers(game: Extract<ExhibitionSnapshot, { status: 'playing' }>) {
  const { batting, batterId, fielders, bases } = game.position;
  const defending = batting === 'away' ? game.home : game.away;
  const pitcher = gamePitcher(defending, fielders?.P);
  const latest = game.latest;
  const fallbackFielders = defending.lineup
    .filter(({ position }) => position !== 'DH' && !fielders?.[position])
    .map(({ id }) => id);
  return [
    ...new Set([
      batterId,
      pitcher.id,
      ...bases,
      ...Object.values(fielders ?? {}),
      ...fallbackFielders,
      ...Object.values(latest?.fielders ?? {}),
      latest?.batterId ?? null,
      latest?.pitcherId ?? null,
      ...(latest?.play?.runners ?? []).map(({ playerId }) => playerId),
      ...[latest?.runnerPlay, ...(latest?.runnerPlays ?? [])].map((play) => play?.runnerId ?? null),
      ...(latest?.incident?.actions ?? []).map(({ runnerId }) => runnerId),
    ]),
  ];
}

function readAppearance(database: DatabaseSync, ids: readonly (string | null)[]) {
  const playerAppearance: Record<string, PlayerAppearance> = {};
  const profile =
    database.prepare(`SELECT id,player -> '$.portrait' AS art, player ->> '$.height' AS height,
    player ->> '$.weight' AS weight FROM players WHERE id IN (${ids.map(() => '?').join(',')})`);
  for (const row of profile.all(...ids)) {
    playerAppearance[String(row.id)] = {
      artwork: row.art ? (JSON.parse(String(row.art)) as PlayerArtwork) : undefined,
      height: typeof row.height === 'number' ? row.height : undefined,
      weight: typeof row.weight === 'number' ? row.weight : undefined,
    };
  }
  return playerAppearance;
}
