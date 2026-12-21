import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { expect, it } from 'vitest';
import { inTransaction } from '#server/infrastructure/storage/database';
import { publishDraft, readDraft, saveDraft } from '#server/application/management/leagues/drafts';
import { complete, fixture } from '#server/baseball/offseason/market/tests/market-fixture';
import { monthlyRolloverCandidates, publishMonthlyRollover } from './monthly-rollover.ts';
import { verifySeasonReadiness } from './monthly-readiness.ts';

const now = Date.parse('2027-01-15T12:00:00Z');
function ready(directory?: string) {
  const db = fixture(directory);
  const draft = readDraft(db, 'continental');
  saveDraft(db, 'continental', {
    revision: draft.revision,
    draft: { ...draft.draft, mode: 'monthly', openingDate: '' },
  });
  db.exec('UPDATE player_contracts SET seasons=5');
  complete(db, 'continental', now);
  db.exec(
    "UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id='continental-1'",
  );
  return db;
}
it('publishes the next monthly season once after the market is ready', () => {
  using db = ready();
  const assigned = db
    .prepare(
      "SELECT id FROM club_roster WHERE team_id='north-1' AND role='pitcher' ORDER BY slot LIMIT 1",
    )
    .get()!;
  db.prepare(
    `INSERT INTO player_workload_carry(player_id,club_id,after_completed,history) VALUES(?,'north-1',0,?)
    ON CONFLICT(player_id) DO UPDATE SET club_id=excluded.club_id,after_completed=0,history=excluded.history`,
  ).run(assigned.id, JSON.stringify([{ id: 'old', at: null, pitches: 90, started: true }]));
  expect(monthlyRolloverCandidates(db)).toEqual(['continental']);
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db.prepare('SELECT history FROM player_workload_carry WHERE player_id=?').get(assigned.id)
      ?.history,
  ).toBe('[]');
  const season = db
    .prepare(
      "SELECT id,opening_date,rules FROM seasons WHERE league_id='continental' ORDER BY number DESC LIMIT 1",
    )
    .get()!;
  expect(season.id).toBe('continental-2');
  expect(season.opening_date).toBe('2027-02');
  expect(JSON.parse(String(season.rules)).monthlyCalendar).toBe('recurring-v1');
  const starts = db
    .prepare(
      "SELECT min(scheduled_at) AS first FROM scheduled_games WHERE season_id='continental-2'",
    )
    .get()!;
  expect(new Date(Number(starts.first)).toISOString().slice(0, 10)).toMatch(/^2027-02-0[12]$/);
  expect(monthlyRolloverCandidates(db)).toEqual([]);
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db.prepare("SELECT count(*) AS n FROM seasons WHERE league_id='continental'").get()?.n,
  ).toBe(2);
});
it('uses the same readiness and publication path for constant and real-time calendars without adding a request', () => {
  using db = ready();
  const constant = readDraft(db, 'continental');
  saveDraft(db, 'continental', {
    revision: constant.revision,
    draft: { ...constant.draft, mode: 'constant', openingDate: '' },
  });
  expect(monthlyRolloverCandidates(db)).toContain('continental');
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db.prepare("SELECT opening_date FROM seasons WHERE id='continental-2'").get()?.opening_date,
  ).toBeNull();
  expect(db.prepare('SELECT count(*) AS n FROM season_publication_requests').get()?.n).toBe(0);

  const second = fixture();
  const draft = readDraft(second, 'continental');
  saveDraft(second, 'continental', {
    revision: draft.revision,
    draft: { ...draft.draft, mode: 'real-time', openingDate: '' },
  });
  second.exec('UPDATE player_contracts SET seasons=5');
  complete(second, 'continental', now);
  second.exec(
    "UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id='continental-1'",
  );
  expect(monthlyRolloverCandidates(second)).toContain('continental');
  inTransaction(second, () => publishMonthlyRollover(second, 'continental', now));
  expect(
    second.prepare("SELECT opening_date FROM seasons WHERE id='continental-2'").get()?.opening_date,
  ).toBe('2027-01-16');
  expect(second.prepare('SELECT count(*) AS n FROM season_publication_requests').get()?.n).toBe(0);
  second.close();
});

it('uses shared trained-position fitting for readiness without changing natural positions', () => {
  using db = ready();
  const player = db
    .prepare(
      "SELECT id FROM club_roster WHERE team_id='north-1' AND role='batter' AND slot<=9 AND json_extract(player,'$.position')='C'",
    )
    .get()!;
  db.prepare(
    "UPDATE players SET player=json_set(player,'$.position','SS','$.trainedPositions',json('[\"C\",\"SS\"]'),'$.secondaryPositions',json('[\"C\"]')) WHERE id=?",
  ).run(player.id);
  expect(() => verifySeasonReadiness(db, readDraft(db, 'continental').draft)).not.toThrow();
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(db.prepare("SELECT 1 FROM seasons WHERE id='continental-2'").get()).toBeDefined();
  expect(
    db
      .prepare("SELECT json_extract(player,'$.position') AS position FROM players WHERE id=?")
      .get(player.id)?.position,
  ).toBe('SS');
});

it('preserves explicit future openings and blocks stale dates without silently changing the year', () => {
  using db = ready();
  let draft = readDraft(db, 'continental');
  saveDraft(db, 'continental', {
    revision: draft.revision,
    draft: { ...draft.draft, mode: 'real-time', openingDate: '2026-01-01' },
  });
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db.prepare("SELECT blocked_reason FROM offseason_windows WHERE season_id='continental-1'").get()
      ?.blocked_reason,
  ).toContain('future opening date');
  expect(db.prepare("SELECT 1 FROM seasons WHERE id='continental-2'").get()).toBeUndefined();
  draft = readDraft(db, 'continental');
  saveDraft(db, 'continental', {
    revision: draft.revision,
    draft: { ...draft.draft, openingDate: '2027-04-09' },
  });
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db.prepare("SELECT opening_date FROM seasons WHERE id='continental-2'").get()?.opening_date,
  ).toBe('2027-04-09');
});
it('leaves a visible reason and retries after an invalid roster is fixed', () => {
  using db = ready();
  const player = db
    .prepare("SELECT id FROM club_roster WHERE team_id='north-1' AND role='pitcher' AND slot=1")
    .get()!;
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(player.id);
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db.prepare("SELECT blocked_reason FROM offseason_windows WHERE season_id='continental-1'").get()
      ?.blocked_reason,
  ).toContain('roster repair');
  expect(db.prepare("SELECT id FROM seasons WHERE id='continental-2'").get()).toBeUndefined();
  db.prepare('UPDATE players SET retired=0 WHERE id=?').run(player.id);
  db.prepare('UPDATE player_memberships SET ended_at=NULL WHERE player_id=?').run(player.id);
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db.prepare("SELECT blocked_reason FROM offseason_windows WHERE season_id='continental-1'").get()
      ?.blocked_reason,
  ).toBeNull();
  expect(db.prepare("SELECT id FROM seasons WHERE id='continental-2'").get()).toBeTruthy();
});

it('commits rollover through the writer and remains idempotent after reopening', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'monthly-rollover-'));
  const db = ready(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    await writer.write([{ monthlyRollover: { leagueId: 'continental', now } }]);
    await writer.write([{ monthlyRollover: { leagueId: 'continental', now } }]);
    expect(
      db.prepare("SELECT count(*) AS n FROM seasons WHERE league_id='continental'").get()?.n,
    ).toBe(2);
    expect(
      db.prepare("SELECT phase FROM offseason_windows WHERE season_id='continental-1'").get()
        ?.phase,
    ).toBe('published');
  } finally {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('discovers and publishes a ready monthly rollover in the background', async () => {
  const { startRosterProcessingRunner } = await import('./runner.ts');
  const directory = mkdtempSync(join(tmpdir(), 'monthly-runner-'));
  const db = ready(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  const errors: unknown[] = [];
  const runner = startRosterProcessingRunner(
    db,
    writer,
    () => now,
    (error) => errors.push(error),
  );
  try {
    await expect
      .poll(() => db.prepare("SELECT id FROM seasons WHERE id='continental-2'").get(), {
        timeout: 5000,
      })
      .toBeTruthy();
    expect(errors).toEqual([]);
  } finally {
    await runner.close();
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('does not publish a roster that has its starters but is below the full target', () => {
  using db = ready();
  const reserve = db
    .prepare("SELECT id FROM club_roster WHERE team_id='north-1' AND role='batter' AND slot=13")
    .get()!;
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(reserve.id);
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db
      .prepare("SELECT phase,blocked_reason FROM offseason_windows WHERE season_id='continental-1'")
      .get(),
  ).toMatchObject({ phase: 'repair', blocked_reason: expect.stringContaining('roster repair') });
  expect(db.prepare("SELECT id FROM seasons WHERE id='continental-2'").get()).toBeUndefined();
});

it('waits for both partner markets and publishes paired calendars atomically in the same month', async () => {
  const { openLeagueDatabase } = await import('#server/infrastructure/storage/database');
  const { initializeInterleague } = await import('#server/baseball/league/repository');
  using db = openLeagueDatabase();
  initializeInterleague(db, {
    seed: 71,
    preset: 'full',
    mode: 'monthly',
    openingDate: '2027-01',
    calendarTimeZone: 'UTC',
  });
  db.exec(
    "UPDATE player_contracts SET seasons=5; UPDATE seasons SET opening_date='2027-02' WHERE id='coastal-1'",
  );
  for (const id of ['continental', 'coastal']) {
    const entry = readDraft(db, id);
    saveDraft(db, id, {
      revision: entry.revision,
      draft: {
        ...entry.draft,
        mode: 'monthly',
        partner: id === 'continental' ? 'coastal' : 'continental',
        openingDate: '',
      },
    });
    complete(db, id, now);
  }
  db.exec("UPDATE offseason_windows SET phase='repair' WHERE league_id='continental'");
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(db.prepare('SELECT count(*) AS n FROM seasons WHERE number=2').get()?.n).toBe(0);
  db.exec("UPDATE offseason_windows SET phase='repair' WHERE league_id='coastal'");
  inTransaction(db, () =>
    publishMonthlyRollover(db, 'continental', Date.parse('2027-02-01T12:00:00Z')),
  );
  const seasons = db
    .prepare(
      'SELECT opening_date,partner_season_id,rules FROM seasons WHERE number=2 ORDER BY league_id',
    )
    .all();
  expect(seasons).toHaveLength(2);
  expect(seasons.map(({ opening_date }) => opening_date)).toEqual(['2027-03', '2027-03']);
  expect(
    seasons.every(({ rules }) => JSON.parse(String(rules)).monthlyCalendar === 'recurring-v1'),
  ).toBe(true);
  expect(seasons.every(({ partner_season_id }) => Boolean(partner_season_id))).toBe(true);
  expect(
    db
      .prepare(
        'SELECT count(*) AS n FROM scheduled_games WHERE away_season_id IS NOT NULL AND season_id LIKE ?',
      )
      .get('%-2')?.n,
  ).toBeGreaterThan(0);
});

it('rolls over a seeded monthly league that has no saved draft', async () => {
  const { openLeagueDatabase } = await import('#server/infrastructure/storage/database');
  const { initializeLeague } = await import('#server/baseball/league/repository');
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short', mode: 'monthly', openingDate: '2027-01' });
  db.exec('UPDATE player_contracts SET seasons=5');
  complete(db, 'continental', now);
  db.exec("UPDATE offseason_windows SET phase='repair' WHERE season_id='continental-1'");
  expect(monthlyRolloverCandidates(db)).toContain('continental');
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db.prepare("SELECT opening_date FROM seasons WHERE id='continental-2'").get()?.opening_date,
  ).toBe('2027-02');
});

it('enforces monthly readiness for manual publication during repair', () => {
  using db = ready();
  const reserve = db
    .prepare("SELECT id FROM club_roster WHERE team_id='north-1' AND role='batter' AND slot=13")
    .get()!;
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(reserve.id);
  const draft = readDraft(db, 'continental');
  expect(() => publishDraft(db, 'continental', draft.revision, undefined, now)).toThrow(
    'roster repair',
  );
  expect(db.prepare("SELECT id FROM seasons WHERE id='continental-2'").get()).toBeUndefined();
});

it('does not select an expired starter even if 25 other players have valid contracts', () => {
  using db = ready();
  const pitcher = db
    .prepare("SELECT id FROM club_roster WHERE team_id='north-1' AND role='pitcher' AND slot=1")
    .get()!;
  db.prepare('UPDATE player_contracts SET seasons=1 WHERE player_id=?').run(pitcher.id);
  db.prepare(
    "INSERT INTO players(id,role,player) SELECT 'extra-pitcher','pitcher',json_set(player,'$.id','extra-pitcher') FROM players WHERE id=?",
  ).run(pitcher.id);
  db.exec(
    "INSERT INTO player_memberships(player_id,team_id,role,slot) VALUES('extra-pitcher','north-1','pitcher',13)",
  );
  db.exec(
    "INSERT INTO player_contracts(id,player_id,team_id,salary,seasons,start_club_season_ordinal,status,policy_version,provenance) VALUES('extra-contract','extra-pitcher','north-1',5,5,1,'active','test','test')",
  );
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db.prepare("SELECT blocked_reason FROM offseason_windows WHERE season_id='continental-1'").get()
      ?.blocked_reason,
  ).toContain('contract');
  expect(db.prepare("SELECT id FROM seasons WHERE id='continental-2'").get()).toBeUndefined();
});

it('permits an injured reserve when healthy players can still field a starting card', () => {
  using db = ready();
  const reserve = db
    .prepare("SELECT id FROM club_roster WHERE team_id='north-1' AND role='batter' AND slot=13")
    .get()!;
  db.prepare(
    "INSERT INTO player_injuries(club_id,player_id,after_completed,games_out) VALUES('north-1',?,0,100000)",
  ).run(reserve.id);
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(db.prepare("SELECT id FROM seasons WHERE id='continental-2'").get()).toBeTruthy();
});

it('does not publish while a club has a live offer', () => {
  using db = ready();
  const player = db.prepare("SELECT id FROM club_roster WHERE team_id='north-1' LIMIT 1").get()!;
  db.prepare(
    "INSERT INTO offseason_offers(id,operation_key,player_id,team_id,salary,seasons,start_club_season_ordinal,status) VALUES('offer','offer',?,'north-1',5,1,2,'live')",
  ).run(player.id);
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  expect(
    db.prepare("SELECT blocked_reason FROM offseason_windows WHERE season_id='continental-1'").get()
      ?.blocked_reason,
  ).toContain('offers');
  expect(db.prepare("SELECT id FROM seasons WHERE id='continental-2'").get()).toBeUndefined();
});

it('keeps a retracted successor unpublished until an explicit replacement is scheduled', async () => {
  const { applyPublicationWrite, readPublication } =
    await import('#server/application/management/publication/requests');
  using db = ready();
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now));
  inTransaction(db, () =>
    applyPublicationWrite(db, {
      kind: 'retract',
      leagueId: 'continental',
      seasonId: 'continental-2',
      now,
    }),
  );
  expect(monthlyRolloverCandidates(db)).toEqual([]);
  inTransaction(db, () => publishMonthlyRollover(db, 'continental', now + 60000));
  expect(db.prepare("SELECT id FROM seasons WHERE id='continental-2'").get()).toBeUndefined();
  inTransaction(db, () =>
    applyPublicationWrite(db, {
      kind: 'request',
      id: 'replacement',
      leagueId: 'continental',
      revision: readDraft(db, 'continental').revision,
      partnerRevision: null,
      period: 'next',
      actor: 'tester',
      now,
    }),
  );
  expect(readPublication(db, 'continental')?.state).toBe('published');
  expect(db.prepare('SELECT * FROM league_publication_holds').all()).toEqual([]);
});
