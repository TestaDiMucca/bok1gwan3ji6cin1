import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { initializePlayerCivicFavorites } from '#server/world/civic/player-favorites';
import { refreshPlayerDirectoryKeys } from '#server/baseball/players/directory-index';
import type { DatabaseSync } from 'node:sqlite';
import {
  bulkPlayerDraftLimit,
  type PlayerDraftPreview,
  type PlayerDraftResult,
} from '#models/management';
import { inTransaction } from '#server/infrastructure/storage/database';
import { activity } from '#server/application/management/accounts';
import { ManagementError } from '#errors/custom-errors';
import { conflict, invalid, object } from '#server/application/management/errors';
import { newPlayerDraft, playerRole } from './player-directory.ts';
import { validatePlayerProfile } from './rosters.ts';
import { readWorldSettings } from '#server/application/management/world/world';

const draftId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function previewBulkPlayers(
  db: DatabaseSync,
  value: unknown,
  gender: unknown = 'random',
): PlayerDraftPreview {
  const count = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  validateCount(count);
  if (gender !== 'random' && gender !== 'M' && gender !== 'F') invalid('Choose a valid gender.');
  const world = readWorldSettings(db, true);
  const ecosystem = gender === 'M' ? 'men' : gender === 'F' ? 'women' : 'open';
  const players = Array.from({ length: count }, (_, index) =>
    newPlayerDraft(world, index % 2 === 0 ? 'batter' : 'pitcher', db, ecosystem),
  );
  return { players };
}

export function saveBulkPlayers(
  db: DatabaseSync,
  input: unknown,
  actor: string,
): PlayerDraftResult {
  const { players } = object(input);
  if (!Array.isArray(players)) invalid('Draft a batch of players.');
  validateCount(players.length);
  return inTransaction(db, () => {
    const records = players.map((entry, index) => validatedRecord(db, entry, index));
    if (new Set(records.map(({ id }) => id)).size !== records.length)
      invalid('Each player in the batch must be distinct.');
    if (storeBatch(db, records))
      activity(db, actor, 'Drafted unsigned players', String(records.length));
    return { count: records.length };
  });
}

function storeBatch(
  db: DatabaseSync,
  records: readonly ReturnType<typeof validatedRecord>[],
): boolean {
  const byId = db.prepare('SELECT role,player FROM players WHERE id=?');
  const existing = records.map(({ id }) => byId.get(id));
  if (existing.some(Boolean)) {
    // Resending a successful request after a lost response must not create another batch or audit entry.
    if (
      records.every(({ role, profile }, index) => {
        const previous = existing[index];
        return (
          previous?.role === role &&
          previous.player === profile &&
          !db
            .prepare('SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
            .get(records[index].id)
        );
      })
    )
      return false;
    conflict('A player in this batch has already been saved. Generate a new batch.');
  }
  const store = db.prepare('INSERT INTO players(id,role,player) VALUES (?,?,?)');
  records.forEach(({ id, role, profile }) => {
    store.run(id, role, profile);
    refreshPlayerDirectoryKeys(db, id, role, JSON.parse(profile));
    initializeReadiness(db, id);
  });
  initializePlayerCivicFavorites(
    db,
    records.map(({ id }) => id),
  );
  return true;
}

function validatedRecord(db: DatabaseSync, input: unknown, index: number) {
  try {
    const { id, role: requestedRole, profile } = object(input);
    if (typeof id !== 'string' || !draftId.test(id)) invalid('Expected a generated player ID.');
    const role = playerRole(requestedRole);
    return {
      id,
      role,
      profile: JSON.stringify(validatePlayerProfile(db, id, role, object(profile))),
    };
  } catch (error) {
    if (error instanceof ManagementError && error.statusCode === 400)
      invalid(`Player ${index + 1} · ${error.message}`);
    throw error;
  }
}

function validateCount(count: number) {
  if (!Number.isSafeInteger(count) || count < 1 || count > bulkPlayerDraftLimit)
    invalid(`Choose between 1 and ${bulkPlayerDraftLimit} players.`);
}
