import { expect, it } from 'vitest';
import { inTransaction } from '#server/infrastructure/storage/database';
import { readOffseason, openOffseason } from '#server/baseball/offseason/windows/repository';
import { applyOffseasonWrite } from '../repository.ts';
import { needsWork } from '#server/baseball/offseason/windows/runner';
import { fixture, complete, preferences, round } from './market-fixture.ts';
import { initializeLeague } from '#server/baseball/league/repository';

it('opens once after the committed champion and holds exclusive rights until the third renewal settlement', () => {
  using db = fixture();
  inTransaction(db, () => openOffseason(db, 'continental-1', 0));
  expect(readOffseason(db, 'continental-1')).toBeNull();
  db.exec('UPDATE player_contracts SET seasons=1');
  for (const row of db.prepare('SELECT id FROM players').all())
    preferences(db, String(row.id), 100);
  complete(db);
  const opened = readOffseason(db, 'continental-1');
  inTransaction(db, () => openOffseason(db, 'continental-1', 999));
  expect(readOffseason(db, 'continental-1')).toEqual(opened);
  round(db, 30000);
  round(db, 60000);
  expect(readOffseason(db, 'continental-1')).toMatchObject({ phase: 'renewing', round: 2 });
  expect(
    db
      .prepare(
        `SELECT count(*) AS n FROM player_memberships m JOIN season_clubs sc ON sc.team_id=m.team_id
        WHERE sc.season_id='continental-1' AND m.ended_at IS NULL`,
      )
      .get()!.n,
  ).toBe(250);
  round(db, 90000);
  expect(readOffseason(db, 'continental-1')).toMatchObject({ phase: 'market', round: 0 });
  expect(
    db
      .prepare(
        `SELECT count(*) AS n FROM player_memberships m JOIN season_clubs sc ON sc.team_id=m.team_id
        WHERE sc.season_id='continental-1' AND m.ended_at IS NULL`,
      )
      .get()!.n,
  ).toBe(0);
  expect(db.prepare('SELECT count(*) AS n FROM released_salary_obligations').get()!.n).toBe(0);
  expect(
    db
      .prepare(
        `SELECT count(*) AS n FROM player_contracts c JOIN teams t ON t.id=c.team_id
        JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
        WHERE l.id='continental' AND c.status='expired'`,
      )
      .get()!.n,
  ).toBe(500);
});

it('pauses a league and the world, permits one requested round and avoids missed-round catch-up', () => {
  using db = fixture();
  complete(db);
  const control = (action: 'pause' | 'resume' | 'advance') =>
    inTransaction(db, () =>
      applyOffseasonWrite(db, {
        kind: 'control',
        seasonId: 'continental-1',
        revision: readOffseason(db, 'continental-1')!.revision,
        action,
        now: 100,
      }),
    );
  control('pause');
  round(db, 900000);
  expect(readOffseason(db, 'continental-1')?.round).toBe(0);
  control('advance');
  round(db, 900000);
  expect(readOffseason(db, 'continental-1')).toMatchObject({ round: 1, paused: true });
  expect(needsWork(db, 999999999)).toBe(false);
  inTransaction(db, () =>
    applyOffseasonWrite(db, { kind: 'world-pause', paused: true, now: 900001 }),
  );
  expect(() => control('advance')).toThrow('Resume the world');
  inTransaction(db, () =>
    applyOffseasonWrite(db, { kind: 'world-pause', paused: false, now: 1000000 }),
  );
  control('resume');
  round(db, 9000000);
  expect(readOffseason(db, 'continental-1')?.round).toBe(2);
  expect(db.prepare('SELECT next_due FROM offseason_clock WHERE id=1').get()!.next_due).toBe(
    9030000,
  );
  expect(needsWork(db, 9000000)).toBe(false);
});

it('runs twelve public rounds, then processes repair without publishing another season', () => {
  using db = fixture();
  complete(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0");
  for (let i = 1; i <= 12; i++) round(db, i * 30000);
  expect(readOffseason(db, 'continental-1')).toMatchObject({
    phase: 'repair',
    round: 0,
    nextDue: null,
  });
  expect(needsWork(db, 999999999)).toBe(true);
  expect(db.prepare('SELECT count(*) AS n FROM seasons').get()!.n).toBe(1);
});

it('renews multiple affordable incumbents in one club batch while retaining their memberships', () => {
  using db = fixture();
  db.exec('UPDATE player_contracts SET seasons=1');
  const before = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND ended_at IS NULL ORDER BY player_id",
    )
    .all();
  for (const person of before) preferences(db, String(person.player_id), 0);
  complete(db);
  round(db, 30000);
  expect(
    Number(
      db
        .prepare(
          "SELECT count(*) AS n FROM offseason_transactions WHERE team_id='north-1' AND kind='renewal'",
        )
        .get()!.n,
    ),
  ).toBeGreaterThan(1);
  expect(
    db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND ended_at IS NULL ORDER BY player_id",
      )
      .all(),
  ).toEqual(before);
  expect(
    db.prepare("SELECT count(*) AS n FROM offseason_offers WHERE status='live'").get()!.n,
  ).toBe(0);
});

it('lets an earlier-finishing league progress while a later league joins the next world tick', () => {
  using db = fixture();
  initializeLeague(db, { seed: 72, preset: 'short', league: 'coastal' });
  db.exec('UPDATE player_contracts SET seasons=5');
  complete(db);
  round(db, 30000);
  round(db, 60000);
  round(db, 90000);
  expect(readOffseason(db, 'continental-1')).toMatchObject({ phase: 'market', round: 0 });
  expect(readOffseason(db, 'coastal-1')).toBeNull();
  complete(db, 'coastal', 100000);
  expect(readOffseason(db, 'coastal-1')?.nextDue).toBe(120000);
  round(db, 120000);
  expect(readOffseason(db, 'continental-1')).toMatchObject({ phase: 'market', round: 1 });
  expect(readOffseason(db, 'coastal-1')).toMatchObject({ phase: 'renewing', round: 1 });
});
