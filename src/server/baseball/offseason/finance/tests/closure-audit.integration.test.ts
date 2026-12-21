import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { createManagedTeam, removeTeam } from '#server/application/management/leagues/clubs';
import { readDraft } from '#server/application/management/leagues/drafts';
import { closeClubFinance, readClubClosureAudit } from '../maintenance.ts';
import { draftPlayer } from '#server/application/management/players/player-directory';
import { assignContractPlayer } from '#server/baseball/offseason/finance/operations';

it('reads retained finance from its owner and promotes a draft closure on deletion', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  inTransaction(db, () => closeClubFinance(db, 'north-1', 'season-end-closure', 10));
  const retained = readClubClosureAudit(db, 'north-1')!;
  expect(retained.ledger).toMatchObject({ budget: { team_id: 'north-1' } });
  expect(
    db.prepare("SELECT ledger FROM contract_closures WHERE team_id='north-1'").get()?.ledger,
  ).toBe('{"source":"live"}');
  const draft = readDraft(db, 'continental');
  const division = draft.draft.divisions[0];
  const created = createManagedTeam(db, 'continental', {
    revision: draft.revision,
    divisionId: division.id,
    cityId: division.teams[0].cityId,
    name: 'Draft Club',
    abbreviation: 'DFC',
    park: 'Draft Park',
    primaryColor: '#123456',
    secondaryColor: '#654321',
  });
  inTransaction(db, () => closeClubFinance(db, created.id, 'removed-from-published-league', 11));
  const before = readClubClosureAudit(db, created.id)!;
  // The management deletion requires farm affiliations to be reconciled first.
  db.prepare('DELETE FROM club_farm_links WHERE parent_team_id=?').run(created.id);
  removeTeam(db, created.id, readDraft(db, 'continental').revision);
  const after = readClubClosureAudit(db, created.id)!;
  expect(after.reason).toBe(before.reason);
  expect(after.closedAt).toBe(before.closedAt);
  expect(after.ledger).toMatchObject({ budget: { team_id: created.id } });
  expect(db.prepare('SELECT 1 FROM teams WHERE id=?').get(created.id)).toBeUndefined();
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  db.prepare('UPDATE contract_closures SET ledger=? WHERE team_id=?').run(
    '{"legacy":true}',
    created.id,
  );
  expect(readClubClosureAudit(db, created.id)?.ledger).toEqual({ legacy: true });
});

it('preserves legacy and final guarantees when deleting a draft club', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 72, preset: 'short' });
  const draft = readDraft(db, 'continental');
  const division = draft.draft.divisions[0];
  const club = createManagedTeam(db, 'continental', {
    revision: draft.revision,
    divisionId: division.id,
    cityId: division.teams[0].cityId,
    name: 'Draft Archive',
    abbreviation: 'DAR',
    park: 'Archive Park',
    primaryColor: '#123456',
    secondaryColor: '#654321',
  });
  const player = draftPlayer(db, { role: 'batter' });
  const slot = Number(
    db
      .prepare(
        "SELECT coalesce(max(slot),0)+1 AS n FROM player_memberships WHERE team_id=? AND role='batter' AND ended_at IS NULL",
      )
      .get(club.id)!.n,
  );
  const teamRevision = Number(
    db.prepare('SELECT revision FROM teams WHERE id=?').get(club.id)!.revision,
  );
  assignContractPlayer(
    db,
    {
      operationKey: 'draft-sign',
      playerId: player.id,
      teamId: club.id,
      slot,
      salary: 5,
      seasons: 3,
      playerRevision: 0,
      teamRevision,
    },
    1,
  );
  const revision = Number(
    db.prepare('SELECT revision FROM players WHERE id=?').get(player.id)!.revision,
  );
  assignContractPlayer(
    db,
    {
      operationKey: 'draft-release',
      playerId: player.id,
      teamId: null,
      salary: 5,
      seasons: 1,
      playerRevision: revision,
    },
    2,
  );
  db.prepare('INSERT INTO contract_closures(team_id,reason,closed_at,ledger) VALUES(?,?,?,?)').run(
    club.id,
    'legacy closure',
    3,
    '{"legacy":true}',
  );
  const receipts = db.prepare('SELECT * FROM contract_operations ORDER BY operation_key').all();
  db.prepare('DELETE FROM club_farm_links WHERE parent_team_id=?').run(club.id);
  const revisionBefore = readDraft(db, 'continental').revision;
  removeTeam(db, club.id, revisionBefore);
  const audit = readClubClosureAudit(db, club.id)!;
  expect(audit).toMatchObject({
    reason: 'legacy closure',
    closedAt: 3,
    ledger: {
      source: 'deleted',
      previous: { legacy: true },
      final: {
        budget: { team_id: club.id },
        contracts: expect.arrayContaining([
          expect.objectContaining({ player_id: player.id, status: 'released' }),
        ]),
      },
    },
  });
  const final = (
    audit.ledger as {
      final: { obligations: unknown[]; transactions: unknown[]; contractUnits: unknown[] };
    }
  ).final;
  expect(
    final.obligations.filter((row) =>
      (row as { contract_id: string }).contract_id.includes('draft-sign'),
    ).length,
  ).toBeGreaterThan(0);
  expect(final.transactions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ operation_key: 'draft-sign' }),
      expect.objectContaining({ operation_key: 'draft-release/release' }),
    ]),
  );
  expect(final.contractUnits.length).toBeGreaterThanOrEqual(3);
  expect(db.prepare('SELECT * FROM contract_operations ORDER BY operation_key').all()).toEqual(
    receipts,
  );
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(() => removeTeam(db, club.id, revisionBefore)).toThrow();
  expect(readClubClosureAudit(db, club.id)).toEqual(audit);
});
