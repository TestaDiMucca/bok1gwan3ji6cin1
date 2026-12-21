import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { initializeTeamFinance } from '#server/baseball/offseason/finance/bootstrap';
import type { LeagueClass } from '#models/league/classification';
import {
  defaultMeasurements,
  fillPortraitDefaults,
} from '#server/application/management/portraits';
import type { DatabaseSync } from 'node:sqlite';
import type { ClubStyle, LeagueBatter, LeaguePitcher } from '#models/league/league';
import { generateReserves } from './roster.ts';
import { ensureDefaultFarm } from '#server/baseball/farms/provisioning/default-farms';
import { refreshPlayerDirectoryKeys } from '#server/baseball/players/directory-index';
import { associatePlayer } from '#server/baseball/players/memberships';
import { initializePlayerCivicFavorites } from '#server/world/civic/player-favorites';
import {
  destinationEcosystem,
  parseEcosystem,
  setPlayerEcosystems,
} from '#server/baseball/players/ecosystems';

export function insertRosterPlayers(
  database: DatabaseSync,
  teamId: string,
  lineup: readonly LeagueBatter[],
  rotation: readonly LeaguePitcher[],
  bench: readonly LeagueBatter[],
  bullpen: readonly LeaguePitcher[],
  existingPlayers: ReadonlySet<string> = new Set(),
): void {
  const world = Boolean(
    database.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='players'").get(),
  );
  const insert = database.prepare(
    world
      ? 'INSERT INTO players(id,role,player) VALUES (?,?,?)'
      : 'INSERT INTO roster_players (id, team_id, role, slot, player) VALUES (?, ?, ?, ?, ?)',
  );
  const membership = world
    ? database.prepare(
        'INSERT INTO player_memberships(player_id,team_id,role,slot) VALUES(?,?,?,?)',
      )
    : undefined;
  const ecosystem =
    world && database.prepare("SELECT 1 FROM sqlite_schema WHERE name='player_ecosystems'").get()
      ? destinationEcosystem(database, teamId)
      : 'men';
  for (const [role, players, offset] of [
    ['batter', lineup, 0],
    ['pitcher', rotation, 0],
    ['batter', bench, 9],
    ['pitcher', bullpen, 5],
  ] as const) {
    players.forEach((player, index) => {
      if (membership && existingPlayers.has(player.id)) {
        associatePlayer(database, player.id, teamId, offset + index + 1);
        return;
      }
      const profile = { ...defaultMeasurements(player.id), ...player };
      fillPortraitDefaults(player.id, profile);
      if (membership) {
        insert.run(player.id, role, JSON.stringify(profile));
        if (ecosystem !== 'men') setPlayerEcosystems(database, player.id, [ecosystem]);
        refreshPlayerDirectoryKeys(database, player.id, role, profile);
        membership.run(player.id, teamId, role, offset + index + 1);
        if (database.prepare("SELECT 1 FROM sqlite_schema WHERE name='player_readiness'").get()) {
          const league = database
            .prepare(
              'SELECT l.classification FROM leagues l JOIN divisions d ON d.league_id=l.id JOIN teams t ON t.division_id=d.id WHERE t.id=?',
            )
            .get(teamId);
          initializeReadiness(
            database,
            player.id,
            (league?.classification ?? 'sun') as LeagueClass,
          );
        }
      } else insert.run(player.id, teamId, role, offset + index + 1, JSON.stringify(profile));
    });
  }
  if (world) {
    initializePlayerCivicFavorites(
      database,
      [...lineup, ...rotation, ...bench, ...bullpen]
        .filter(({ id }) => !existingPlayers.has(id))
        .map(({ id }) => id),
    );
    initializeTeamFinance(database, teamId);
    const eligible = database
      .prepare(
        `SELECT 1 FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
         WHERE t.id=? AND l.competition_kind='ordinary' AND l.archived=0
         AND l.classification IN ('sun','earth')`,
      )
      .get(teamId);
    if (eligible) ensureDefaultFarm(database, teamId);
  }
}

export function backfillReserves(database: DatabaseSync): void {
  const hasEcosystem = Boolean(
    database.prepare("SELECT 1 FROM pragma_table_info('leagues') WHERE name='ecosystem'").get(),
  );
  const clubs = database
    .prepare(
      `
    SELECT t.id, t.style, s.seed, ${hasEcosystem ? 'l.ecosystem' : "'men' AS ecosystem"} FROM teams t JOIN divisions d ON d.id = t.division_id
    JOIN leagues l ON l.id=d.league_id
    JOIN seasons s ON s.league_id = d.league_id AND s.number = 1
  `,
    )
    .all();
  for (const { id, style, seed, ecosystem } of clubs) {
    const teamId = String(id);
    const { bench, bullpen } = generateReserves({
      teamId,
      seed: Number(seed),
      style: style as ClubStyle,
      ecosystem: parseEcosystem(ecosystem),
    });
    insertRosterPlayers(database, teamId, [], [], bench, bullpen);
  }
}
