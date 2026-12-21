import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import type { EditorSession } from '#models/management';

it('saves civic edits through the writer when another connection holds the lock', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-civic-lock-'));
  const app = buildApp({
    dataDirectory: directory,
    allowAdminBootstrap: true,
    maintenanceMode: true,
  });
  let lock: DatabaseSync | undefined;
  const headers = { host: 'localhost:3000', origin: 'http://localhost:3000' };
  try {
    const login = await app.inject({
      method: 'POST',
      url: '/api/manage/sign-in',
      headers,
      payload: { username: 'admin', password: 'beisbol' },
    });
    expect(login.statusCode).toBe(200);
    const session = {
      ...headers,
      cookie: String(login.headers['set-cookie']).split(';')[0],
      'x-csrf-token': login.json<EditorSession>().csrf,
    };
    const password = await app.inject({
      method: 'POST',
      url: '/api/manage/password',
      headers: session,
      payload: { password: 'new host password' },
    });
    expect(password.statusCode).toBe(200);
    const current = {
      ...session,
      'x-csrf-token': password.json<EditorSession>().csrf,
      cookie: String(password.headers['set-cookie'] ?? session.cookie).split(';')[0],
    };
    const path = '/api/manage/world/civic';
    const figures = (await app.inject({ url: path, headers: current })).json().figures;
    const figure = figures[0];
    const created = await app.inject({
      method: 'POST',
      url: path,
      headers: current,
      payload: { ...figure, name: 'New civic figure', hometownId: figure.hometown.id },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({
      name: 'New civic figure',
      hometown: figure.hometown,
      currentCity: figure.hometown,
    });
    expect(created.json().id).not.toBe(figure.id);
    lock = new DatabaseSync(join(directory, 'world.sqlite'), { timeout: 0 });
    lock.exec('BEGIN IMMEDIATE');
    const saving = app.inject({
      method: 'PUT',
      url: path + '/' + figure.id,
      headers: current,
      payload: { ...figure, name: 'Updated civic figure', hometownId: figure.hometown.id },
    });
    const release = sleep(150).then(() => lock!.exec('ROLLBACK'));
    const response = await saving;
    await release;
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      name: 'Updated civic figure',
      revision: figure.revision + 1,
    });
    const count = lock
      .prepare("SELECT count(*) AS n FROM management_activity WHERE action='Updated civic figure'")
      .get();
    expect(count?.n).toBe(1);
  } finally {
    lock?.close();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
