import { setTimeout as yieldWriter } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { startRosterProcessingRunner } from '#server/baseball/offseason/windows/runner';
import type { WriteOperation } from '#server/infrastructure/storage/write-queue';
import { fixture, complete } from './market-fixture.ts';
import { applyOffseasonWrite } from '../repository.ts';
import { inTransaction } from '#server/infrastructure/storage/database';

it('limits a season repair step to the requested season', () => {
  using db = fixture();
  initializeLeague(db, { seed: 72, league: 'coastal', preset: 'short' });
  complete(db);
  complete(db, 'coastal');
  db.exec("UPDATE offseason_windows SET phase='repair',next_due=NULL");
  inTransaction(db, () =>
    applyOffseasonWrite(db, {
      kind: 'step',
      now: 30_000,
      trigger: { kind: 'season-repair', seasonId: 'continental-1' },
    }),
  );
  expect(
    db.prepare("SELECT phase FROM offseason_windows WHERE season_id='coastal-1'").get(),
  ).toMatchObject({ phase: 'repair' });
});

it('does not log a roster change for a scoped repair with no need', async () => {
  using db = fixture();
  db.prepare(
    "INSERT INTO in_season_roster_repairs(team_id,employer_id) VALUES('north-1','north-1')",
  ).run();
  const logs: Record<string, unknown>[] = [];
  const writes: WriteOperation[] = [];
  const runner = startRosterProcessingRunner(
    db,
    {
      write: async (operations) => {
        writes.push(...operations);
        for (const operation of operations) {
          if ('offseason' in operation)
            inTransaction(db, () => applyOffseasonWrite(db, operation.offseason));
        }
      },
    },
    () => 30_000,
    (error) => {
      throw error;
    },
    (fields) => logs.push(fields),
  );
  try {
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    expect(logs).toEqual([]);
    expect(writes[0]).toMatchObject({
      offseason: { trigger: { kind: 'game-injury', teamId: 'north-1', gameId: null } },
    });
    expect(writes.filter((op) => 'offseason' in op)).toHaveLength(1);
  } finally {
    await runner.close();
  }
});

it('checks a ready league for publication while another league still has market work', async () => {
  using db = fixture();
  initializeLeague(db, { seed: 72, league: 'coastal', preset: 'short' });
  complete(db);
  complete(db, 'coastal');
  db.prepare("UPDATE offseason_windows SET phase='ready' WHERE season_id='continental-1'").run();
  const written: WriteOperation[] = [];
  const errors: unknown[] = [];
  const runner = startRosterProcessingRunner(
    db,
    {
      write: async (operations) => {
        written.push(...operations);
        await yieldWriter(1);
      },
    },
    () => 30_000,
    (error) => errors.push(error),
  );
  try {
    await vi.waitFor(() =>
      expect(
        written.some(
          (operation) =>
            'monthlyRollover' in operation && operation.monthlyRollover.leagueId === 'continental',
        ),
      ).toBe(true),
    );
    expect(errors).toEqual([]);
    expect(
      db.prepare("SELECT phase FROM offseason_windows WHERE season_id='coastal-1'").get()!.phase,
    ).toBe('renewing');
  } finally {
    await runner.close();
  }
});
