import { createManagedLeague } from '#server/application/management/leagues/clubs';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import { checkpointWrites, startGameWrite } from '#server/baseball/league/history/game-checkpoints';
import { readTeamRoster } from '#server/baseball/league/repository';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { expect, it } from 'vitest';
import { initializeLeague, initializeInterleague, readSeason } from '#server/baseball/league/repository';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import {
  readDraft,
  writeDraft,
  prepareDraftSchedule,
  publishDraft,
} from '#server/application/management/leagues/drafts';
import { openOffseason } from '#server/baseball/offseason/windows/repository';
import type { PublicationPeriod } from '#models/season-publication';
import { applyPublicationWrite, readPublication, hasPublication } from './requests.ts';
import { previewPublication } from './options.ts';
import { retractSeason } from './retraction.ts';

const confirmation = Date.parse('2026-12-09T12:00:00Z');
function setup(
  mode: 'monthly' | 'real-time' = 'monthly',
  openingDate = mode === 'monthly' ? '2027-01' : '2027-04-15',
) {
  const db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short', mode, openingDate });
  db.exec(
    "UPDATE world_cities SET host_override='topLevel'; UPDATE player_contracts SET seasons=5",
  );
  return db;
}
function queue(
  db: ReturnType<typeof setup>,
  period: PublicationPeriod = 'current',
  now = confirmation,
  id = 'request',
) {
  inTransaction(db, () =>
    applyPublicationWrite(db, {
      kind: 'request',
      id,
      leagueId: 'continental',
      revision: readDraft(db, 'continental').revision,
      partnerRevision: null,
      period,
      actor: 'tester',
      now,
    }),
  );
}
function process(db: ReturnType<typeof setup>, now = confirmation, id = 'request') {
  inTransaction(db, () => applyPublicationWrite(db, { kind: 'process', id, now }));
}
function complete(db: ReturnType<typeof setup>, now: number) {
  db.exec("INSERT INTO season_playoffs VALUES('continental-1','[]','north-1')");
  inTransaction(db, () => openOffseason(db, 'continental-1', now));
  db.exec("UPDATE offseason_windows SET phase='ready'");
}
it('previews January rather than February and queues behind the current calendar instead of throwing', () => {
  using db = setup();
  const preview = previewPublication(db, 'continental', confirmation);
  expect(preview.calendar.choices.find((c) => c.period === 'next')?.openingDate).toBe('2027-01');
  expect(new Date(preview.preview[0].scheduledAt!).toISOString()).toContain('2027-01');
  queue(db, 'next');
  process(db);
  expect(readPublication(db, 'continental')).toMatchObject({
    state: 'queued',
    error: null,
    requestedOpeningDate: '2027-01',
  });
  expect(readSeason(db, 'continental')?.number).toBe(1);
  const later = Date.parse('2027-02-15T12:00:00Z');
  complete(db, later);
  process(db, later);
  expect(readPublication(db, 'continental')).toMatchObject({
    state: 'published',
    resolvedOpeningDate: '2027-03',
    catchUpCutoff: null,
  });
  expect(readSeason(db, 'continental')).toMatchObject({ number: 2, openingDate: '2027-03' });
});
it.each(['monthly', 'real-time'] as const)(
  'publishes a %s current-period calendar once with a fixed persisted catch-up cutoff',
  (mode) => {
    using db = setup(mode);
    retractSeason(db, 'continental', 'continental-1', confirmation);
    queue(db);
    process(db);
    process(db, confirmation + 1000);
    expect(readPublication(db, 'continental')).toMatchObject({
      state: 'catching-up',
      catchUpCutoff: confirmation,
      season: 1,
    });
    expect(readSeason(db, 'continental')?.openingDate).toBe(
      mode === 'monthly' ? '2026-12' : '2026-04-15',
    );
    expect(db.prepare('SELECT count(*) AS n FROM seasons').get()!.n).toBe(1);
    expect(db.prepare('SELECT cutoff FROM league_catch_up').get()!.cutoff).toBe(confirmation);
    inTransaction(db, () =>
      applyPublicationWrite(db, { kind: 'finish-catch-up', seasonIds: ['continental-1'] }),
    );
    expect(readPublication(db, 'continental')?.state).toBe('published');
    expect(hasPublication(db, 'continental')).toBe(false);
  },
);
it('cancels an uncommitted calendar and retracts an unstarted publication back into the same draft flow', () => {
  using db = setup();
  queue(db, 'next');
  inTransaction(db, () =>
    applyPublicationWrite(db, { kind: 'cancel', id: 'request', revision: 0 }),
  );
  expect(db.prepare('SELECT count(*) AS n FROM seasons').get()!.n).toBe(1);
  retractSeason(db, 'continental', 'continental-1', confirmation);
  queue(db, 'next', confirmation, 'second');
  process(db, confirmation, 'second');
  const before = db.prepare('SELECT * FROM players ORDER BY id').all();
  inTransaction(db, () =>
    applyPublicationWrite(db, {
      kind: 'retract',
      leagueId: 'continental',
      seasonId: 'continental-1',
      now: confirmation,
    }),
  );
  expect(readPublication(db, 'continental')?.state).toBe('cancelled');
  expect(readSeason(db, 'continental')).toBeUndefined();
  expect(db.prepare('SELECT * FROM players ORDER BY id').all()).toEqual(before);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
it('invalidates a changed draft and surfaces invalid leap-year dates without a worker retry loop', () => {
  using db = setup('real-time', '2028-02-29');
  const requested = Date.parse('2028-02-01T12:00:00Z');
  queue(db, 'current', requested);
  const later = Date.parse('2029-03-01T12:00:00Z');
  complete(db, later);
  process(db, later);
  expect(readPublication(db, 'continental')).toMatchObject({
    state: 'queued',
    error: expect.stringContaining('valid'),
  });
  const draft = readDraft(db, 'continental');
  inTransaction(db, () => writeDraft(db, 'continental', draft.revision, draft.draft));
  process(db, later);
  expect(readPublication(db, 'continental')).toMatchObject({
    state: 'failed',
    error: expect.stringContaining('draft changed'),
  });
  expect(readSeason(db, 'continental')?.number).toBe(1);
});

it('guards both paired draft revisions and publishes both calendars with the same confirmed cutoff', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 21, preset: 'full', mode: 'monthly', openingDate: '2027-01' });
  db.exec(
    "UPDATE world_cities SET host_override='topLevel'; UPDATE player_contracts SET seasons=5",
  );
  retractSeason(db, 'continental', 'continental-1', confirmation);
  const command = {
    kind: 'request' as const,
    id: 'paired',
    leagueId: 'continental',
    revision: readDraft(db, 'continental').revision,
    partnerRevision: readDraft(db, 'coastal').revision,
    period: 'current' as const,
    actor: 'tester',
    now: confirmation,
  };
  expect(() =>
    inTransaction(db, () => applyPublicationWrite(db, { ...command, partnerRevision: -1 })),
  ).toThrow();
  expect(readSeason(db, 'continental')).toBeUndefined();
  expect(readSeason(db, 'coastal')).toBeUndefined();
  inTransaction(db, () => applyPublicationWrite(db, command));
  const first = readSeason(db, 'continental')!,
    second = readSeason(db, 'coastal')!;
  expect(first.partnerSeasonId).toBe(second.id);
  expect(second.partnerSeasonId).toBe(first.id);
  expect(first.openingDate).toBe(second.openingDate);
  expect(readPublication(db, 'continental')).toEqual(readPublication(db, 'coastal'));
  expect(db.prepare('SELECT cutoff FROM league_catch_up').all()).toEqual([
    { cutoff: confirmation },
    { cutoff: confirmation },
  ]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('rechecks a prepared paired calendar before publishing either league', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 24, preset: 'full', mode: 'monthly', openingDate: '2027-01' });
  db.exec(
    "UPDATE world_cities SET host_override='topLevel'; UPDATE player_contracts SET seasons=5",
  );
  retractSeason(db, 'continental', 'continental-1', confirmation);
  const prepared = prepareDraftSchedule(db, 'continental', confirmation);
  const draft = readDraft(db, 'continental');
  const partner = readDraft(db, 'coastal');
  expect(prepared.schedule.kind).toBe('paired');
  expect(() =>
    publishDraft(db, 'continental', draft.revision, partner.revision, confirmation, undefined, {
      ...prepared,
      key: 'stale',
    }),
  ).toThrow('calendar changed');
  expect(readSeason(db, 'continental')).toBeUndefined();
  expect(readSeason(db, 'coastal')).toBeUndefined();
  publishDraft(
    db,
    'continental',
    draft.revision,
    partner.revision,
    confirmation,
    undefined,
    prepared,
  );
  expect(db.prepare('SELECT count(*) AS n FROM scheduled_games').get()?.n).toBe(
    prepared.schedule.games.length,
  );
  expect(readSeason(db, 'continental')?.partnerSeasonId).toBe(readSeason(db, 'coastal')?.id);
});

it('publishes paired calendars atomically while a reader retains its prior snapshot', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'paired-publication-'));
  const db = openLeagueDatabase(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    initializeInterleague(db, {
      seed: 25,
      preset: 'full',
      mode: 'monthly',
      openingDate: '2027-01',
    });
    db.exec(
      "UPDATE world_cities SET host_override='topLevel'; UPDATE player_contracts SET seasons=5",
    );
    retractSeason(db, 'continental', 'continental-1', confirmation);
    const independent = createManagedLeague(db, {
      template: 'continental',
      name: 'Independent',
      seed: 26,
    });
    publishDraft(db, independent.id, readDraft(db, independent.id).revision, null, confirmation);
    const season = readSeason(db, independent.id)!;
    const game = db
      .prepare('SELECT * FROM scheduled_games WHERE season_id=? ORDER BY slate,slot LIMIT 1')
      .get(season.id)!;
    const frozen = {
      ...leagueGameInputs({
        away: { roster: readTeamRoster(db, String(game.away_team_id))!, gameNumber: 1 },
        home: { roster: readTeamRoster(db, String(game.home_team_id))!, gameNumber: 1 },
        rules: JSON.parse(season.rules),
        seed: 42,
        phase: 'regular',
        tuningProfile: 'standard-v8',
        engine: 7,
      }),
      engine: 7 as const,
    };
    const playback = createLeaguePlayback(frozen);
    await writer.write([startGameWrite(String(game.id), frozen, playback.snapshot())]);
    const event = playback.advance()!;
    const revision = readDraft(db, 'continental').revision;
    const partnerRevision = readDraft(db, 'coastal').revision;
    db.exec('BEGIN');
    expect(db.prepare('SELECT count(*) AS n FROM seasons').get()?.n).toBe(1);
    await writer.write([
      {
        publication: {
          kind: 'request',
          id: 'worker-paired',
          leagueId: 'continental',
          revision,
          partnerRevision,
          period: 'current',
          actor: 'tester',
          now: confirmation,
        },
      },
      ...checkpointWrites(String(game.id), 0, [event], playback.snapshot(), confirmation),
    ]);
    expect(db.prepare('SELECT count(*) AS n FROM seasons').get()?.n).toBe(1);
    db.exec('ROLLBACK');
    expect(db.prepare('SELECT count(*) AS n FROM seasons').get()?.n).toBe(3);
    expect(
      db.prepare('SELECT cursor FROM league_game_runs WHERE game_id=?').get(game.id)?.cursor,
    ).toBe(1);
    expect(readSeason(db, 'continental')?.partnerSeasonId).toBe(readSeason(db, 'coastal')?.id);
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('keeps next-season publication queued while the offseason is active', () => {
  using db = setup();
  db.exec("INSERT INTO season_playoffs VALUES('continental-1','[]','north-1')");
  inTransaction(db, () => openOffseason(db, 'continental-1', confirmation));
  queue(db, 'next');
  process(db);
  expect(readPublication(db, 'continental')).toMatchObject({ state: 'queued', error: null });
  expect(readSeason(db, 'continental')?.number).toBe(1);
  db.exec("UPDATE offseason_windows SET phase='ready'");
  process(db);
  expect(readPublication(db, 'continental')?.state).toBe('published');
  expect(readSeason(db, 'continental')?.number).toBe(2);
});
