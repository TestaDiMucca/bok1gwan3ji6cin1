import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { generateRoster } from '#server/world/seeding/players/roster';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import {
  applyScrubWrite,
  readScrubGame,
  readScrubSettings,
  type ScrubWrite,
} from '#server/baseball/simulation/scrub/runtime/repository';
import { assignmentsFromFixture } from '#server/baseball/simulation/scrub/roster';
import { scrubOverview } from './overview.ts';
import { lineupPreparationNeeded, readPreparedLineups } from './lineups.ts';

const at = (time: string) => Date.parse(`2026-12-08T${time}Z`);
function fixture(count = 25) {
  const db = openLeagueDatabase();
  const roster = generateRoster({ teamId: 'pool', seed: 81, style: 'balanced' });
  [...roster.lineup, ...roster.bench, ...roster.rotation, ...roster.bullpen]
    .slice(0, count)
    .forEach((player) => {
      db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
        player.id,
        'repertoire' in player ? 'pitcher' : 'batter',
        JSON.stringify(player),
      );
      initializeReadiness(db, player.id);
    });
  write(db, { kind: 'initialize', now: at('00:00'), timeZone: 'UTC' });
  return db;
}
const write = (db: ReturnType<typeof openLeagueDatabase>, value: ScrubWrite) =>
  inTransaction(db, () => applyScrubWrite(db, value));
function ordinaryRows(db: ReturnType<typeof openLeagueDatabase>) {
  return db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'scrub_%' ORDER BY name",
    )
    .all()
    .map(({ name }) => [name, db.prepare(`SELECT * FROM ${name}`).all()]);
}
it('shows the eligible pool before the hour, persists announced lineups at the boundary, and freezes them only at start', () => {
  using db = fixture();
  const before = ordinaryRows(db);
  write(db, { kind: 'prepare', now: at('16:59:59') });
  expect(scrubOverview(db, at('16:59:59'), false)).toMatchObject({
    now: at('16:59:59'),
    nextAt: at('18:00'),
    lineupsAt: at('17:00'),
  });
  expect(scrubOverview(db, at('16:59:59'), false).pool).toHaveLength(25);
  expect(scrubOverview(db, at('16:59:59'), false).lineups).toBeUndefined();
  expect(lineupPreparationNeeded(db, readScrubSettings(db), at('17:00'))).toBe(true);
  write(db, { kind: 'prepare', now: at('17:00') });
  const plan = readPreparedLineups(db, readScrubSettings(db), at('18:00'))!;
  expect(plan.away).toHaveLength(9);
  expect(plan.home).toHaveLength(9);
  expect(
    scrubOverview(db, at('17:00'), false).lineups?.away.lineup.map(({ id, position }) => ({
      id,
      position,
    })),
  ).toEqual(plan.away);
  expect(scrubOverview(db, at('17:00'), false).pool).toEqual([]);
  expect(readScrubSettings(db).lastDate).toBeUndefined();
  expect(readScrubGame(db)).toBeUndefined();
  expect(ordinaryRows(db)).toEqual(before);
  write(db, { kind: 'prepare', now: at('17:59') });
  expect(readPreparedLineups(db, readScrubSettings(db), at('18:00'))).toEqual(plan);
  db.prepare("UPDATE players SET player=json_set(player,'$.traits.reads',0.9) WHERE id=?").run(
    plan.away[0].id,
  );
  write(db, { kind: 'claim', now: at('18:00') });
  const game = readScrubGame(db)!;
  expect(assignmentsFromFixture(game.frozen.fixture)).toEqual(plan);
  expect(game.frozen.readiness?.players[plan.away[0].id].traits.reads).toBe(0.9);
  expect(db.prepare('SELECT count(*) AS n FROM scrub_lineup_plan').get()?.n).toBe(0);
});
it('prepares immediately after an in-window time change, invalidates later times, and never consumes a date during preparation', () => {
  using db = fixture();
  write(db, { kind: 'settings', now: at('16:45'), revision: 0, enabled: true, time: '17:30' });
  expect(readPreparedLineups(db, readScrubSettings(db), at('17:30'))).toBeDefined();
  write(db, { kind: 'settings', now: at('16:46'), revision: 1, enabled: true, time: '20:00' });
  expect(scrubOverview(db, at('16:46'), false).lineups).toBeUndefined();
  expect(db.prepare('SELECT count(*) AS n FROM scrub_lineup_plan').get()?.n).toBe(0);
  write(db, { kind: 'settings', now: at('19:20'), revision: 2, enabled: false, time: '20:00' });
  write(db, { kind: 'settings', now: at('19:21'), revision: 3, enabled: true, time: '20:00' });
  expect(readPreparedLineups(db, readScrubSettings(db), at('20:00'))).toBeDefined();
  write(db, { kind: 'settings', now: at('19:22'), revision: 4, enabled: true, time: '18:00' });
  expect(scrubOverview(db, at('19:22'), false).lineups).toBeUndefined();
  expect(readScrubSettings(db).lastDate).toBeUndefined();
});
it('retains starter assignments when reserves change, rechecks starter eligibility, and rebuilds before start if needed', () => {
  using db = fixture();
  write(db, { kind: 'prepare', now: at('17:00') });
  const plan = readPreparedLineups(db, readScrubSettings(db), at('18:00'))!;
  const selected = new Set([...plan.away, ...plan.home].map(({ id }) => id));
  const spare = db
    .prepare('SELECT id FROM players')
    .all()
    .find(({ id }) => !selected.has(String(id)))!;
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(spare.id);
  write(db, { kind: 'prepare', now: at('17:01') });
  expect(readPreparedLineups(db, readScrubSettings(db), at('18:00'))).toEqual(plan);
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(plan.away[0].id);
  expect(scrubOverview(db, at('17:02'), false).lineups).toBeUndefined();
  expect(scrubOverview(db, at('17:02'), false).pool).toHaveLength(23);
  write(db, { kind: 'prepare', now: at('17:02') });
  const rebuilt = readPreparedLineups(db, readScrubSettings(db), at('18:00'))!;
  expect([...rebuilt.away, ...rebuilt.home].some(({ id }) => id === plan.away[0].id)).toBe(false);
  write(db, { kind: 'claim', now: at('18:00') });
  expect(assignmentsFromFixture(readScrubGame(db)!.frozen.fixture)).toEqual(rebuilt);
});
it('retries an undersized preparation pool without consuming the slot, and skips only if still short at start', () => {
  using db = fixture(17);
  write(db, { kind: 'prepare', now: at('17:00') });
  expect(scrubOverview(db, at('17:00'), false).pool).toHaveLength(17);
  expect(scrubOverview(db, at('17:00'), false).missingPlayers).toBe(1);
  expect(readScrubSettings(db).lastDate).toBeUndefined();
  const extra = generateRoster({ teamId: 'extra', seed: 1, style: 'balanced' }).lineup[0];
  db.prepare("INSERT INTO players(id,role,player) VALUES(?,'batter',?)").run(
    extra.id,
    JSON.stringify(extra),
  );
  write(db, { kind: 'prepare', now: at('17:10') });
  expect(scrubOverview(db, at('17:10'), false).lineups).toBeDefined();
  expect(scrubOverview(db, at('17:10'), false).missingPlayers).toBe(0);
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(extra.id);
  write(db, { kind: 'claim', now: at('18:00') });
  expect(readScrubSettings(db)).toMatchObject({ lastDate: '2026-12-08', lastOutcome: 'skipped' });
  expect(readScrubGame(db)).toBeUndefined();
});
it('rolls back a failed settings and preparation write together', () => {
  using db = fixture();
  expect(() =>
    inTransaction(db, () => {
      applyScrubWrite(db, {
        kind: 'settings',
        now: at('16:45'),
        revision: 0,
        enabled: true,
        time: '17:30',
      });
      throw new Error('failure');
    }),
  ).toThrow('failure');
  expect(readScrubSettings(db)).toMatchObject({ revision: 0, time: '18:00' });
  expect(db.prepare('SELECT count(*) AS n FROM scrub_lineup_plan').get()?.n).toBe(0);
});

it.each([
  ['02:30', '2026-03-08T09:00Z', '2026-03-08T10:00Z'],
  ['01:30', '2026-11-01T07:30Z', '2026-11-01T08:30Z'],
])('prepares %s one elapsed hour before its DST-resolved start', (time, lead, start) => {
  using db = fixture();
  const readyAt = Date.parse(lead),
    gameAt = Date.parse(start);
  db.prepare(
    "UPDATE scrub_settings SET time_zone='America/Los_Angeles',daily_time=?,effective_from=?",
  ).run(time, readyAt - 3_600_000);
  write(db, { kind: 'prepare', now: readyAt - 1 });
  expect(scrubOverview(db, readyAt - 1, false).lineups).toBeUndefined();
  write(db, { kind: 'prepare', now: readyAt });
  expect(scrubOverview(db, readyAt, false)).toMatchObject({
    nextAt: gameAt,
    lineupsAt: readyAt,
    lineups: { scheduledAt: gameAt },
  });
  expect(readScrubSettings(db).lastDate).toBeUndefined();
});
