import type { DatabaseSync } from 'node:sqlite';
import {
  isLeagueEcosystem,
  leagueEcosystems,
  ecosystemLabels,
  type LeagueEcosystem,
} from '#models/league/ecosystem';
import { conflict, invalid, missing } from '#server/application/management/errors';

export function parseEcosystem(value: unknown, fallback: LeagueEcosystem = 'men'): LeagueEcosystem {
  if (value === undefined) return fallback;
  if (!isLeagueEcosystem(value)) invalid('Choose a valid league ecosystem.');
  return value;
}

export function playerEcosystems(db: DatabaseSync, playerId: string): LeagueEcosystem[] {
  const rows = db
    .prepare('SELECT ecosystem FROM player_ecosystems WHERE player_id=?')
    .all(playerId);
  return leagueEcosystems.filter((ecosystem) => rows.some((row) => row.ecosystem === ecosystem));
}

export function destinationEcosystem(db: DatabaseSync, teamId: string): LeagueEcosystem {
  const row = db.prepare('SELECT ecosystem FROM team_ecosystems WHERE team_id=?').get(teamId);
  if (!isLeagueEcosystem(row?.ecosystem)) missing('The destination club has no ecosystem.');
  return row.ecosystem;
}

export function playerEligibleForTeam(db: DatabaseSync, playerId: string, teamId: string): boolean {
  const ecosystem = destinationEcosystem(db, teamId);
  return Boolean(
    db
      .prepare('SELECT 1 FROM player_ecosystems WHERE player_id=? AND ecosystem=?')
      .get(playerId, ecosystem),
  );
}

export function assertPlayerEligible(db: DatabaseSync, playerId: string, teamId: string) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='player_ecosystems'").get()) return;
  if (!playerEligibleForTeam(db, playerId, teamId))
    conflict(
      `This player is not eligible for the ${ecosystemLabels[destinationEcosystem(db, teamId)]} ecosystem.`,
    );
}

export function setPlayerEcosystems(db: DatabaseSync, playerId: string, value: unknown) {
  if (!Array.isArray(value) || !value.length || !value.every(isLeagueEcosystem))
    invalid('Choose at least one eligible ecosystem.');
  const selected = new Set<LeagueEcosystem>(value);
  const required = db
    .prepare(
      `SELECT t.ecosystem FROM player_memberships m
    JOIN team_ecosystems t ON t.team_id=m.team_id WHERE m.player_id=? AND m.ended_at IS NULL`,
    )
    .all(playerId);
  if (required.some(({ ecosystem }) => !isLeagueEcosystem(ecosystem) || !selected.has(ecosystem)))
    conflict('An active assignment requires this ecosystem. Reassign the player first.');
  const add = db.prepare('INSERT OR IGNORE INTO player_ecosystems VALUES(?,?)');
  for (const ecosystem of selected) add.run(playerId, ecosystem);
  const remove = db.prepare('DELETE FROM player_ecosystems WHERE player_id=? AND ecosystem=?');
  for (const ecosystem of playerEcosystems(db, playerId))
    if (!selected.has(ecosystem)) remove.run(playerId, ecosystem);
}

export function validateLeagueEcosystem(
  db: DatabaseSync,
  leagueId: string,
  ecosystem: LeagueEcosystem,
) {
  const invalidAssignment = db
    .prepare(
      `SELECT 1 FROM player_memberships m
    JOIN team_ecosystems t ON t.team_id=m.team_id
    WHERE t.league_id=? AND m.ended_at IS NULL AND NOT EXISTS
      (SELECT 1 FROM player_ecosystems e WHERE e.player_id=m.player_id AND e.ecosystem=?) LIMIT 1`,
    )
    .get(leagueId, ecosystem);
  if (invalidAssignment)
    conflict('Active assignments do not all qualify for the proposed ecosystem.');
}

export function validateAssignmentEcosystems(db: DatabaseSync) {
  const invalidAssignment = db
    .prepare(
      `SELECT 1 FROM player_memberships m
    LEFT JOIN team_ecosystems t ON t.team_id=m.team_id WHERE m.ended_at IS NULL AND
    (t.ecosystem IS NULL OR NOT EXISTS(SELECT 1 FROM player_ecosystems e
      WHERE e.player_id=m.player_id AND e.ecosystem=t.ecosystem)) LIMIT 1`,
    )
    .get();
  if (invalidAssignment)
    conflict('The farm change would leave players in an ineligible ecosystem.');
}
