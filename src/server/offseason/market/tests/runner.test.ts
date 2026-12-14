import { setTimeout as yieldWriter } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { initializeLeague } from '#server/league/repository';
import { startOffseasonRunner } from '#server/offseason/windows/runner';
import type { WriteOperation } from '#server/storage/write-queue';
import { fixture, complete } from './market-fixture.ts';

it('checks a ready league for publication while another league still has market work', async () => {
  using db = fixture();
  initializeLeague(db, { seed: 72, league: 'coastal', preset: 'short' });
  complete(db);
  complete(db, 'coastal');
  db.prepare("UPDATE offseason_windows SET phase='ready' WHERE season_id='continental-1'").run();
  const written: WriteOperation[] = [];
  const errors: unknown[] = [];
  const runner = startOffseasonRunner(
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
