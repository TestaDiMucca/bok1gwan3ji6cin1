import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import Fastify from 'fastify';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeWorldCities } from '#server/world/cities/seeding';
import { registerCities } from '#server/web/routes/cities/routes';
import { initializeCityEconomy } from './businesses.ts';

it('exposes public businesses without funding data and protects management', async () => {
  const app = buildApp();
  try {
    const world = (await app.inject('/api/world')).json();
    const id = world.cities[0].id;
    const response = await app.inject('/api/cities/' + id + '/economy');
    expect(response.statusCode).toBe(200);
    const data = response.json();
    expect(data.businesses.length).toBeGreaterThan(0);
    expect(data.businesses[0]).not.toHaveProperty('amount');
    expect(data).not.toHaveProperty('clubs');
    expect((await app.inject('/api/manage/world/cities/' + id + '/economy')).statusCode).toBe(401);
    expect((await app.inject('/api/cities/missing/economy')).statusCode).toBe(404);
  } finally {
    await app.close();
  }
});

it('returns saved skyline choices and hides the economy page when no businesses remain', async () => {
  using db = openLeagueDatabase();
  initializeWorldCities(db, 71);
  initializeCityEconomy(db, 71, Date.now());
  const city = db.prepare('SELECT id FROM world_cities ORDER BY id LIMIT 1').get()!;
  const skyline = { back: 'mountains', mid: 'forest', front: 'village' };
  db.prepare('UPDATE world_cities SET skyline=? WHERE id=?').run(JSON.stringify(skyline), city.id);
  const app = Fastify();
  registerCities(app, db);
  try {
    const path = '/api/cities/' + city.id;
    expect((await app.inject(path + '/economy')).json()).toMatchObject({ city: { skyline } });
    db.prepare("UPDATE city_businesses SET status='closed' WHERE city_id=?").run(city.id);
    expect((await app.inject(path + '/economy')).statusCode).toBe(404);
    expect((await app.inject(path)).json()).toMatchObject({ businessCount: 0 });
  } finally {
    await app.close();
  }
});
