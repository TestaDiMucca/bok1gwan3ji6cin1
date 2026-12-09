import { defaultMeasurements, fillPortraitDefaults } from '#server/management/portraits';
import type { DatabaseSync } from 'node:sqlite';
import type { ClubStyle, LeagueBatter, LeaguePitcher } from '#models/league/league';
import { generateReserves } from './roster.ts';

export function insertRosterPlayers(
  database: DatabaseSync,
  teamId: string,
  lineup: readonly LeagueBatter[],
  rotation: readonly LeaguePitcher[],
  bench: readonly LeagueBatter[],
  bullpen: readonly LeaguePitcher[],
): void {
  const insert = database.prepare(
    'INSERT INTO roster_players (id, team_id, role, slot, player) VALUES (?, ?, ?, ?, ?)',
  );
  for (const [role, players, offset] of [
    ['batter', lineup, 0],
    ['pitcher', rotation, 0],
    ['batter', bench, 9],
    ['pitcher', bullpen, 5],
  ] as const) {
    players.forEach((player, index) => {
      const profile = { ...defaultMeasurements(player.id), ...player };
      fillPortraitDefaults(player.id, profile);
      insert.run(player.id, teamId, role, offset + index + 1, JSON.stringify(profile));
    });
  }
}

export function backfillReserves(database: DatabaseSync): void {
  const clubs = database
    .prepare(
      `
    SELECT t.id, t.style, s.seed FROM teams t JOIN divisions d ON d.id = t.division_id
    JOIN seasons s ON s.league_id = d.league_id AND s.number = 1
  `,
    )
    .all();
  for (const { id, style, seed } of clubs) {
    const teamId = String(id);
    const { bench, bullpen } = generateReserves({
      teamId,
      seed: Number(seed),
      style: style as ClubStyle,
    });
    insertRosterPlayers(database, teamId, [], [], bench, bullpen);
  }
}
