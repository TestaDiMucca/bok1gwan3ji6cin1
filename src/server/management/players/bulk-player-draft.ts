import type { DatabaseSync } from 'node:sqlite';
import {
  bulkPlayerDraftLimit,
  type PlayerDraftPreview,
  type PlayerDraftResult,
  type PlayerReserveLeague,
} from '#models/management';
import { inTransaction } from '#server/storage/database';
import { activity } from '#server/management/accounts';
import {
  conflict,
  invalid,
  ManagementError,
  object,
  validateText,
} from '#server/management/errors';
import { newPlayerDraft, playerRole } from './player-directory.ts';
import { validatePlayerProfile } from './rosters.ts';
import { readWorld } from '#server/management/world/world';

const draftId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function previewBulkPlayers(db: DatabaseSync, value: unknown): PlayerDraftPreview {
  const count = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  validateCount(count);
  const leagues = db
    .prepare('SELECT id,name FROM leagues WHERE archived=0 ORDER BY name COLLATE NOCASE,id')
    .all() as unknown as PlayerReserveLeague[];
  if (!leagues.length) conflict('Create an active league before drafting a batch.');
  const world = readWorld(db, true);
  const players = Array.from({ length: count }, (_, index) =>
    newPlayerDraft(world, index % 2 === 0 ? 'batter' : 'pitcher'),
  );
  return { leagues, players };
}

export function saveBulkPlayers(
  db: DatabaseSync,
  input: unknown,
  actor: string,
): PlayerDraftResult {
  const { leagueId: target, players } = object(input);
  const leagueId = validateText(target, 'reserve league');
  if (!Array.isArray(players)) invalid('Draft a batch of players.');
  validateCount(players.length);
  return inTransaction(db, () => {
    const league = db
      .prepare('SELECT id,name FROM leagues WHERE id=? AND archived=0')
      .get(leagueId) as PlayerReserveLeague | undefined;
    if (!league) invalid('Choose an active reserve league.');
    const records = players.map((entry, index) => validatedRecord(db, entry, index));
    if (new Set(records.map(({ id }) => id)).size !== records.length)
      invalid('Each player in the batch must be distinct.');
    if (storeBatch(db, leagueId, records))
      activity(db, actor, 'Drafted unsigned players', `${leagueId}: ${records.length}`);
    return { league, count: records.length };
  });
}

function storeBatch(
  db: DatabaseSync,
  leagueId: string,
  records: readonly ReturnType<typeof validatedRecord>[],
): boolean {
  const byId = db.prepare('SELECT role,player,league_id FROM unsigned_players WHERE id=?');
  const existing = records.map(({ id }) => byId.get(id));
  if (existing.some(Boolean)) {
    // Resending a successful request after a lost response must not create another batch or audit entry.
    if (
      records.every(({ role, profile }, index) => {
        const previous = existing[index];
        return (
          previous?.league_id === leagueId && previous.role === role && previous.player === profile
        );
      })
    )
      return false;
    conflict('A player in this batch has already been saved. Generate a new batch.');
  }
  const signed = db.prepare('SELECT 1 FROM roster_players WHERE id=?');
  if (records.some(({ id }) => signed.get(id)))
    conflict('A player in this batch already belongs to a club.');
  const store = db.prepare(
    'INSERT INTO unsigned_players(id,role,player,league_id) VALUES (?,?,?,?)',
  );
  records.forEach(({ id, role, profile }) => store.run(id, role, profile, leagueId));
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
