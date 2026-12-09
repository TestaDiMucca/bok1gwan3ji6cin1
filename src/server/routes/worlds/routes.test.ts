import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import { openLeagueDatabase } from '#server/storage/database';
import { initializeLeague } from '#server/league/repository';
import { createSession, currentSession } from '#server/management/accounts';
function setup(directory: string) {
  using db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short' });
  db.exec(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','host','hash','admin',0),('editor','editor','hash','editor',0)",
  );
  const headers = (id: string) => {
    const token = createSession(db, { id } as Parameters<typeof createSession>[1]);
    return {
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      cookie: `baseball_session=${token}`,
      'x-csrf-token': currentSession(db, token)!.csrf,
    };
  };
  return { admin: headers('admin'), editor: headers('editor') };
}
it('creates cities-only worlds live, scopes editor grants, pauses/resumes, and deletes the last world without recreating it', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'world-admin-'));
  const session = setup(directory);
  let app = buildApp({ dataDirectory: directory });
  try {
    expect(
      (await app.inject({ url: '/api/installation', headers: session.editor })).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/installation/worlds',
          headers: session.editor,
          payload: { name: 'Denied', seed: 41 },
        })
      ).statusCode,
    ).toBe(403);
    const created = await app.inject({
      method: 'POST',
      url: '/api/installation/worlds',
      headers: session.admin,
      payload: { name: 'Fresh World', seed: 41 },
    });
    expect(created.statusCode).toBe(201);
    const world = created.json();
    const prefix = `/api/worlds/${world.id}`;
    const data = (await app.inject(`${prefix}/world`)).json();
    expect(data.name).toBe('Fresh World');
    expect(data.cities.length).toBeGreaterThanOrEqual(45);
    expect(data.cities.length).toBeLessThanOrEqual(50);
    expect((await app.inject(`${prefix}/leagues`)).json()).toEqual([]);
    expect(
      (await app.inject({ url: `${prefix}/manage/world`, headers: session.editor })).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/api/installation/worlds/${world.id}/editors`,
          headers: session.admin,
          payload: { editors: ['editor'] },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ url: `${prefix}/manage/players`, headers: session.editor })).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/installation/worlds/${world.id}/pause`,
          headers: session.admin,
          payload: {},
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await app.inject('/api/worlds'))
        .json()
        .find((value: { id: string }) => value.id === world.id).status,
    ).toBe('paused');
    expect(
      (await app.inject({ method: 'POST', url: `${prefix}/exhibition/start` })).statusCode,
    ).toBe(409);
    await app.close();
    app = buildApp({ dataDirectory: directory });
    expect(
      (await app.inject('/api/worlds'))
        .json()
        .find((value: { id: string }) => value.id === world.id).status,
    ).toBe('paused');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/installation/worlds/${world.id}/resume`,
          headers: session.admin,
          payload: {},
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/installation/worlds/${world.id}`,
          headers: session.admin,
          payload: { confirmation: 'wrong' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/installation/worlds/${world.id}`,
          headers: session.admin,
          payload: { confirmation: 'Fresh World' },
        })
      ).statusCode,
    ).toBe(204);
    expect((await app.inject(`${prefix}/world`)).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/installation/worlds/${world.id}`,
          headers: session.admin,
          payload: { confirmation: 'Fresh World' },
        })
      ).statusCode,
    ).toBe(204);
    const defaultName = (await app.inject('/api/world')).json().name;
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/installation/worlds/default',
          headers: session.admin,
          payload: { confirmation: defaultName },
        })
      ).statusCode,
    ).toBe(204);
    expect((await app.inject('/api/worlds')).json()).toEqual([]);
    expect(existsSync(join(directory, 'world.sqlite'))).toBe(false);
    expect(existsSync(join(directory, 'installation.sqlite'))).toBe(true);
    await app.close();
    app = buildApp({ dataDirectory: directory });
    expect((await app.inject('/api/worlds')).json()).toEqual([]);
    expect(
      (await app.inject({ url: '/api/installation', headers: session.admin })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ url: '/api/manage/session', headers: session.admin })).json().account.id,
    ).toBe('admin');
    const replacement = await app.inject({
      method: 'POST',
      url: '/api/installation/worlds',
      headers: session.admin,
      payload: { name: 'Replacement', seed: 41 },
    });
    expect(replacement.statusCode).toBe(201);
    expect(replacement.json().id).not.toBe(world.id);
    expect(existsSync(join(directory, 'world.sqlite'))).toBe(false);
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('validates, seeds, and reloads a world with custom land and decorative shapes', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'world-map-upload-'));
  const session = setup(directory);
  let app = buildApp({ dataDirectory: directory });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g id="land"><polygon points="20,20 920,20 920,460 20,460"/></g><g id="decoration"><circle cx="300" cy="200" r="8" fill="#123456"/></g></svg>`;
  try {
    const request = (url: string, payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url, headers: session.admin, payload });
    const preview = await request('/api/installation/world-map/preview', { svg });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().land).toHaveLength(1);
    expect(preview.json().svg).toContain('circle');
    for (const bad of [
      svg.replace('0 0 960 480', '0 0 20 20'),
      svg.replace('<circle', '<script'),
      svg.replace('20,20 920,20 920,460 20,460', '20,20 920,460 920,20 20,460'),
      svg.replace('id="land"', 'id="decoration"'),
    ]) {
      expect((await request('/api/installation/world-map/preview', { svg: bad })).statusCode).toBe(
        400,
      );
    }
    const created = await request('/api/installation/worlds', { name: 'Custom', seed: 93, svg });
    expect(created.statusCode).toBe(201);
    const id = created.json().id;
    const map = (await app.inject(`/api/worlds/${id}/world`)).json();
    expect(map.map.land).toEqual(preview.json().land);
    expect(map.cities.length).toBeGreaterThanOrEqual(45);
    expect(
      map.cities.every(
        ({ x, y }: { x: number; y: number }) => x >= 20 && x < 920 && y >= 20 && y < 460,
      ),
    ).toBe(true);
    await app.close();
    app = buildApp({ dataDirectory: directory });
    const restarted = (await app.inject(`/api/worlds/${id}/world`)).json();
    expect(restarted.map).toEqual(map.map);
    expect(restarted.cities).toEqual(map.cities);
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
