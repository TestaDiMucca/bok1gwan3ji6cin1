import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { readDraft } from '#server/application/management/leagues/drafts';
import { retractSeason } from './retraction.ts';
import { applyPublicationWrite, readPublication } from './requests.ts';

it('resumes a persisted confirmed catch-up through the normal writer and stops at its fixed cutoff', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'publication-recovery-'));
  const db = openLeagueDatabase(directory);
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    initializeLeague(db, {
      seed: 21,
      preset: 'short',
      mode: 'monthly',
      openingDate: '2026-12',
      calendarTimeZone: hostTimeZone(),
    });
    db.exec(
      "UPDATE world_cities SET host_override='topLevel'; UPDATE player_contracts SET seasons=5",
    );
    const cutoff = Number(
      db.prepare('SELECT min(scheduled_at) AS time FROM scheduled_games').get()!.time,
    );
    const expectedResults = Number(
      db
        .prepare('SELECT count(*) AS n FROM scheduled_games WHERE season_id=? AND scheduled_at<=?')
        .get('continental-1', cutoff)!.n,
    );
    retractSeason(db, 'continental', 'continental-1', cutoff);
    inTransaction(db, () =>
      applyPublicationWrite(db, {
        kind: 'request',
        id: 'recovery',
        leagueId: 'continental',
        revision: readDraft(db, 'continental').revision,
        partnerRevision: null,
        period: 'current',
        actor: 'tester',
        now: cutoff,
      }),
    );
    expect(readPublication(db, 'continental')?.state).toBe('catching-up');
    const options = {
      dataDirectory: directory,
      leaguePacing: {
        pitchMs: 10000,
        slatePauseMs: 0,
        now: () => cutoff,
        wait: (_ms: number, signal: AbortSignal) => sleep(5, undefined, { signal }),
      },
    };
    app = buildApp(options);
    await app.ready();
    await expect
      .poll(() => readPublication(db, 'continental')?.state, { timeout: 15000 })
      .toBe('published');
    expect(db.prepare('SELECT count(*) AS n FROM league_game_results').get()!.n).toBe(
      expectedResults,
    );
    expect(db.prepare('SELECT count(*) AS n FROM league_catch_up').get()!.n).toBe(0);
    expect(
      db
        .prepare(
          'SELECT count(*) AS n FROM league_game_runs r JOIN scheduled_games g ON g.id=r.game_id WHERE g.scheduled_at>?',
        )
        .get(cutoff)!.n,
    ).toBe(0);
    await app.close();
    app = buildApp(options);
    await app.ready();
    await sleep(300);
    expect(db.prepare('SELECT count(*) AS n FROM league_game_results').get()!.n).toBe(
      expectedResults,
    );
  } finally {
    await app?.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 20000);
