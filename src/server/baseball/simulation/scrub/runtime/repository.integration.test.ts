import { expect, it } from 'vitest';
import {
  stageArtwork,
  cleanupArtwork,
  saveUploadSettings,
} from '#server/application/management/artwork/artwork';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { generateRoster } from '#server/world/seeding/players/roster';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { associatePlayer } from '#server/baseball/players/memberships';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import {
  applyScrubWrite,
  readScrubGame,
  readScrubSettings,
  type ScrubWrite,
} from './repository.ts';

function fixture(count = 18) {
  const db = openLeagueDatabase();
  const roster = generateRoster({ teamId: 'pool', seed: 81, style: 'balanced' });
  [...roster.lineup, ...roster.bench, ...roster.rotation, ...roster.bullpen]
    .slice(0, count)
    .forEach((player) => {
      const role = 'repertoire' in player ? 'pitcher' : 'batter';
      db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
        player.id,
        role,
        JSON.stringify(player),
      );
      initializeReadiness(db, player.id);
    });
  write(db, { kind: 'initialize', now: Date.parse('2026-12-01Z'), timeZone: 'UTC' });
  return db;
}
const write = (db: ReturnType<typeof openLeagueDatabase>, input: ScrubWrite) =>
  inTransaction(db, () => applyScrubWrite(db, input));
const at = (date: string) => Date.parse(`${date}T18:00Z`);
it('consumes shortage slots once and retains the latest final until an actual game starts', () => {
  using db = fixture(17);
  write(db, { kind: 'claim', now: at('2026-12-03') });
  expect(readScrubSettings(db)).toMatchObject({ lastDate: '2026-12-03', lastOutcome: 'skipped' });
  expect(readScrubGame(db)).toBeUndefined();
  const player = generateRoster({ teamId: 'extra', seed: 1, style: 'balanced' }).lineup[0];
  db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
    player.id,
    'batter',
    JSON.stringify(player),
  );
  write(db, { kind: 'claim', now: at('2026-12-03') + 1 });
  expect(readScrubGame(db)).toBeUndefined();
  write(db, { kind: 'claim', now: at('2026-12-05') });
  const game = readScrubGame(db)!;
  expect(game.date).toBe('2026-12-05');
  // A later due slot cannot replace an active game.
  write(db, { kind: 'claim', now: at('2026-12-06') });
  expect(readScrubGame(db)?.id).toBe(game.id);
  const playback = createPlayback(game.frozen);
  let cursor = 0;
  while (playback.snapshot().status === 'playing') {
    playback.advance();
    cursor++;
  }
  write(db, {
    kind: 'checkpoint',
    id: game.id,
    previous: 0,
    cursor,
    snapshot: playback.snapshot(),
  });
  const final = readScrubGame(db)!;
  expect(final.applied).toBe(true);
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(player.id);
  write(db, { kind: 'claim', now: at('2026-12-07') });
  expect(readScrubSettings(db)).toMatchObject({ lastDate: '2026-12-07', lastOutcome: 'skipped' });
  expect(readScrubGame(db)).toEqual(final);
});
it('applies settings only to future slots without changing the active game or consumed date', () => {
  using db = fixture();
  write(db, { kind: 'claim', now: at('2026-12-03') });
  const game = readScrubGame(db);
  write(db, {
    kind: 'settings',
    now: at('2026-12-03') + 1,
    revision: 0,
    enabled: false,
    time: '17:00',
  });
  expect(readScrubGame(db)).toEqual(game);
  write(db, {
    kind: 'settings',
    now: at('2026-12-04') + 1,
    revision: 1,
    enabled: true,
    time: '16:00',
  });
  expect(readScrubSettings(db)).toMatchObject({
    lastDate: '2026-12-03',
    effectiveFrom: at('2026-12-04') + 1,
  });
  expect(() =>
    write(db, {
      kind: 'settings',
      now: at('2026-12-04'),
      revision: 0,
      enabled: true,
      time: '18:00',
    }),
  ).toThrow('changed');
});
it('rolls back slot consumption and frozen inputs when the start transaction fails', () => {
  using db = fixture();
  expect(() =>
    inTransaction(db, () => {
      applyScrubWrite(db, { kind: 'claim', now: at('2026-12-03') });
      throw new Error('write failure');
    }),
  ).toThrow('write failure');
  expect(readScrubSettings(db).lastDate).toBeUndefined();
  expect(readScrubGame(db)).toBeUndefined();
  write(db, { kind: 'claim', now: at('2026-12-03') });
  expect(readScrubGame(db)?.date).toBe('2026-12-03');
});
it('checks signings at committed start and keeps a frozen person after a later signing', () => {
  using db = fixture();
  db.exec(
    "INSERT INTO leagues(id,name) VALUES('l','L'); INSERT INTO divisions VALUES('d','l','D',1);     INSERT INTO teams(id,division_id,ordinal,name,location,abbreviation,style) VALUES('t','d',1,'T','C','TT','balanced');",
  );
  const person = db.prepare('SELECT id,role FROM players LIMIT 1').get()!;
  associatePlayer(db, String(person.id), 't', 1);
  write(db, { kind: 'claim', now: at('2026-12-03') });
  expect(readScrubGame(db)).toBeUndefined();
  associatePlayer(db, String(person.id), null);
  write(db, { kind: 'claim', now: at('2026-12-04') });
  const frozen = readScrubGame(db)!;
  associatePlayer(db, String(person.id), 't', 1);
  expect(readScrubGame(db)).toEqual(frozen);
});

it('waits for future slots after re-enabling or moving a time backward, without a second slot on a consumed date', () => {
  using db = fixture(17);
  write(db, {
    kind: 'settings',
    now: at('2026-12-03') + 1,
    revision: 0,
    enabled: false,
    time: '18:00',
  });
  write(db, {
    kind: 'settings',
    now: at('2026-12-04') + 1,
    revision: 1,
    enabled: true,
    time: '18:00',
  });
  write(db, { kind: 'claim', now: at('2026-12-04') + 2 });
  expect(readScrubSettings(db).lastDate).toBeUndefined();
  write(db, { kind: 'claim', now: at('2026-12-05') });
  expect(readScrubSettings(db).lastDate).toBe('2026-12-05');
  write(db, {
    kind: 'settings',
    now: at('2026-12-05') + 1,
    revision: 2,
    enabled: true,
    time: '19:00',
  });
  write(db, { kind: 'claim', now: at('2026-12-05') + 3_600_000 });
  expect(readScrubSettings(db).lastDate).toBe('2026-12-05');
  write(db, { kind: 'settings', now: at('2026-12-06'), revision: 3, enabled: true, time: '17:00' });
  write(db, { kind: 'claim', now: at('2026-12-06') + 1 });
  expect(readScrubSettings(db).lastDate).toBe('2026-12-05');
  write(db, { kind: 'claim', now: at('2026-12-07') });
  expect(readScrubSettings(db).lastDate).toBe('2026-12-07');
});

it('retains artwork used only by the frozen current scrub game until it is replaced', () => {
  using db = fixture();
  const customId = stageArtwork(db, {
    kind: 'logo',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#369"/></svg>',
  }).id;
  db.prepare("UPDATE players SET player=json_set(player,'$.portrait.customId',?)").run(customId);
  write(db, { kind: 'claim', now: at('2026-12-03') });
  db.exec("UPDATE players SET player=json_remove(player,'$.portrait.customId')");
  saveUploadSettings(db, { quotaBytes: 2_000_000, cleanupEnabled: true });
  cleanupArtwork(db, 0);
  cleanupArtwork(db, 86_400_000);
  expect(db.prepare('SELECT id FROM artwork WHERE id=?').get(customId)?.id).toBe(customId);
  db.exec('DELETE FROM scrub_current_game');
  cleanupArtwork(db, 172_800_000);
  cleanupArtwork(db, 259_200_000);
  expect(db.prepare('SELECT id FROM artwork WHERE id=?').get(customId)).toBeUndefined();
});

it('persists optional pace overrides without moving the schedule cutoff or replacing prepared lineups', () => {
  using db = fixture();
  const now = at('2026-12-03') - 30 * 60_000;
  write(db, { kind: 'prepare', now });
  const plan = db.prepare('SELECT * FROM scrub_lineup_plan').get();
  expect(plan).toBeDefined();
  const initial = readScrubSettings(db);
  const settings = { kind: 'settings' as const, now, enabled: true, time: '18:00' };
  write(db, { ...settings, revision: 0, pitchMs: 7000 });
  expect(readScrubSettings(db)).toMatchObject({
    pitchMs: 7000,
    effectiveFrom: initial.effectiveFrom,
  });
  expect(db.prepare('SELECT * FROM scrub_lineup_plan').get()).toEqual(plan);
  write(db, { ...settings, revision: 1 });
  expect(readScrubSettings(db).pitchMs).toBe(7000);
  expect(() => write(db, { ...settings, revision: 2, pitchMs: 999 })).toThrow('between');
  expect(() => write(db, { ...settings, revision: 2, pitchMs: 60001 })).toThrow('between');
  expect(readScrubSettings(db).revision).toBe(2);
  write(db, { ...settings, revision: 2, pitchMs: null });
  expect(readScrubSettings(db).pitchMs).toBeNull();
  expect(db.prepare('SELECT * FROM scrub_lineup_plan').get()).toEqual(plan);
});
