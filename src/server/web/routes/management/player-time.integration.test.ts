import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';

it('protects private progression reads and requires CSRF and a current revision for writes', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-time-api-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 94, preset: 'short' });
  const id = String(db.prepare('SELECT id FROM players WHERE public_known=1 LIMIT 1').get()!.id);
  db.close();
  const app = buildApp({ dataDirectory: directory, allowAdminBootstrap: true });
  const headers = { host: 'localhost:3000', origin: 'http://localhost:3000' };
  const request = (
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    payload?: object,
    cookie?: string,
    csrf?: string,
  ) =>
    app.inject({
      method,
      url,
      payload,
      headers: { ...headers, ...(cookie && { cookie }), ...(csrf && { 'x-csrf-token': csrf }) },
    });
  try {
    const publicPath = `/api/players/${id}/time`;
    const editPath = `/api/manage/players/${id}/time`;
    expect((await request('GET', publicPath)).statusCode).toBe(403);
    expect((await request('GET', editPath)).statusCode).toBe(401);
    const login = await request('POST', '/api/manage/sign-in', {
      username: 'admin',
      password: 'beisbol',
    });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    const changed = await request(
      'POST',
      '/api/manage/password',
      { password: 'progression test password' },
      cookie,
      login.json().csrf,
    );
    const current = String(changed.headers['set-cookie']).split(';')[0]!;
    const csrf = changed.json().csrf;
    const read = await request('GET', publicPath, undefined, current);
    expect(read.statusCode).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    const view = read.json();
    const input = { ...view, age: 35, overrides: {}, burdenOverride: 0 };
    expect((await request('PUT', editPath, input, current, 'invalid')).statusCode).toBe(403);
    const saved = await request('PUT', editPath, input, current, csrf);
    expect(saved.statusCode).toBe(200);
    expect(saved.headers['cache-control']).toBe('no-store');
    expect((await request('PUT', editPath, input, current, csrf)).statusCode).toBe(409);
    const publicPlayer = await request('GET', `/api/players/${id}`);
    expect(publicPlayer.body).not.toContain('"burdenOverride"');
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
