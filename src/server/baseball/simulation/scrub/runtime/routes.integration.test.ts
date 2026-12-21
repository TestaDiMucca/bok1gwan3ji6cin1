import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { createSession, currentSession } from '#server/application/management/accounts';
import { generateRoster } from '#server/world/seeding/players/roster';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import {
  addCatalogWorld,
  ensureDefaultWorld,
  openWorldCatalog,
  worldDirectory,
} from '#server/world/lifecycle/catalog';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { slotAt } from './slots.ts';
import { applyScrubWrite, readScrubGame } from './repository.ts';

async function until(check: () => boolean) {
  for (let n = 0; n < 200; n++) {
    if (check()) return;
    await sleep(10);
  }
  throw new Error('Expected scrub progress.');
}
it('isolates automatic world games, enforces admin settings and removes paused scrub storage with its world', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-scrub-worlds-'));
  let app: ReturnType<typeof buildApp> | undefined;
  const zone = hostTimeZone(),
    now = slotAt('2026-12-08', '18:00', zone)! + 1;
  const first = openLeagueDatabase(directory);
  const catalog = openWorldCatalog(directory);
  ensureDefaultWorld(catalog, first);
  const second = addCatalogWorld(catalog, 'Other World', 13);
  const otherDirectory = worldDirectory(directory, second)!;
  const other = openLeagueDatabase(otherDirectory);
  first.exec(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('host','host','hash','admin',0),('editor','editor','hash','editor',0)",
  );
  const adminToken = createSession(first, { id: 'host' } as Parameters<typeof createSession>[1]);
  const editorToken = createSession(first, { id: 'editor' } as Parameters<typeof createSession>[1]);
  const headers = (token: string) => ({
    host: 'localhost:3000',
    origin: 'http://localhost:3000',
    cookie: `baseball_session=${token}`,
    'x-csrf-token': currentSession(first, token)!.csrf,
  });
  const admin = headers(adminToken),
    editor = headers(editorToken);
  for (const [db, name] of [
    [first, 'First'],
    [other, 'Other'],
  ] as const) {
    const roster = generateRoster({ teamId: 'unsigned', seed: 19, style: 'balanced' });
    [...roster.lineup, ...roster.bench, ...roster.rotation, ...roster.bullpen].forEach((source) => {
      const player = { ...source, name: `${name} ${source.name}` };
      db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
        player.id,
        'repertoire' in player ? 'pitcher' : 'batter',
        JSON.stringify(player),
      );
      initializeReadiness(db, player.id);
    });
    inTransaction(db, () =>
      applyScrubWrite(db, { kind: 'initialize', now: now - 86_400_000, timeZone: zone }),
    );
  }
  other.prepare('UPDATE world_settings SET name=?').run('Other World');
  catalog.close();
  try {
    app = buildApp({
      dataDirectory: directory,
      leaguePacing: { pitchMs: 5, slatePauseMs: 0, now: () => now },
      exhibitionPitchMs: 5,
    });
    const get = await app.inject('/api/scrub');
    expect(get.statusCode).toBe(200);
    expect((await app.inject('/api/manage/scrub')).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/manage/scrub', headers: editor })).statusCode).toBe(403);
    const settings = (await app.inject({ url: '/api/manage/scrub', headers: admin })).json();
    expect(settings).toMatchObject({ enabled: true, time: '18:00', timeZone: zone });
    await until(
      () => (readScrubGame(first)?.cursor ?? 0) > 0 && (readScrubGame(other)?.cursor ?? 0) > 0,
    );
    const save = (revision: number, time = '18:00') =>
      app!.inject({
        method: 'PUT',
        url: '/api/manage/scrub',
        headers: admin,
        payload: { revision, enabled: false, time },
      });
    expect((await save(settings.revision)).statusCode).toBe(200);
    expect((await save(settings.revision)).statusCode).toBe(409);
    expect((await save(settings.revision + 1, '29:00')).statusCode).toBe(400);
    await until(
      () => (readScrubGame(first)?.cursor ?? 0) > 0 && (readScrubGame(other)?.cursor ?? 0) > 0,
    );
    expect(readScrubGame(first)?.snapshot.away.lineup[0].name).toMatch(/^First /);
    expect(readScrubGame(other)?.snapshot.away.lineup[0].name).toMatch(/^Other /);
    const scoped = (await app.inject(`/api/worlds/${second.id}/scrub`)).json();
    expect(scoped.game.id).toBe(readScrubGame(other)?.id);
    expect(scoped.game.snapshot.away.lineup[0].name).toMatch(/^Other /);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/installation/worlds/default/pause',
          headers: admin,
        })
      ).statusCode,
    ).toBe(200);
    const saved = readScrubGame(first)!;
    const previous = readScrubGame(other)!.cursor;
    await until(() => readScrubGame(other)!.cursor > previous);
    expect(readScrubGame(first)).toEqual(saved);
    expect((await app.inject('/api/scrub')).json().paused).toBe(true);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/installation/worlds/${second.id}`,
          headers: admin,
          payload: { confirmation: 'Other World' },
        })
      ).statusCode,
    ).toBe(204);
    expect(existsSync(otherDirectory)).toBe(false);
    expect((await app.inject(`/api/worlds/${second.id}/scrub`)).statusCode).toBe(404);
  } finally {
    await app?.close();
    first.close();
    other.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
