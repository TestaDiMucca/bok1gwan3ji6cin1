import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import type { RailMapData } from '#models/world/rail';

it('serves city pages and the weighted interest catalog publicly with scoped aliases and validated pagination', async () => {
  const app = buildApp();
  try {
    const world = (await app.inject('/api/worlds/default/world')).json();
    const city = world.cities[0];
    const path = `/cities/${city.id}`;
    expect((await app.inject(`/api/manage/world/cities/${city.id}`)).statusCode).toBe(401);
    const detail = await app.inject(`/api/worlds/default${path}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      city,
      teams: [],
      parks: [],
      players: [],
      playerCount: 0,
      hasNext: false,
    });
    expect((await app.inject(`/api${path}`)).json()).toEqual(detail.json());
    const rail = (await app.inject('/api/worlds/default/world/rail')).json() as RailMapData;
    const line = rail.lines[0];
    expect(line).toBeDefined();
    const [origin, neighbor] = line.stops;
    const connected = (await app.inject(`/api/worlds/default/cities/${origin}`)).json();
    expect(connected.connections).toContainEqual({
      id: neighbor,
      name: rail.names[neighbor],
      kind: line.kind,
    });
    expect(connected.connections.every((city: { id: string }) => city.id !== origin)).toBe(true);
    const interests = (await app.inject('/api/worlds/default/interests')).json();
    expect(interests.length).toBeGreaterThanOrEqual(20);
    expect((await app.inject('/api/interests')).json()).toEqual(interests);
    for (const page of ['0', '-1', '1.5', 'Infinity', '100001'])
      expect((await app.inject(`/api${path}?page=${page}`)).statusCode).toBe(400);
    expect((await app.inject('/api/cities/missing')).statusCode).toBe(404);
    expect((await app.inject(`/api/worlds/missing${path}`)).statusCode).toBe(404);
  } finally {
    await app.close();
  }
});
