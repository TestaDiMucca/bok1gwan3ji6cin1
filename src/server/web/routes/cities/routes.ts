import { readCityAttendance } from '#server/world/civic-economy/attendance';
import { regionalAudience } from '#server/world/civic-economy/audience';
import { readCityEvents } from '#server/world/civic-economy/events';
import { civicDay } from '#server/world/civic/calendar';
import { readCivicFigure, readCivicFigures, readCivicMap } from '#server/world/civic/repository';
import { civicInfluenceLevel } from '#server/world/civic/influence';
import { readCityConnections, readRailMap } from '#server/world/rail/repository';
import type { CivicFigure, PublicCivicFigure } from '#models/world/civic';
import { readPublicBusinesses } from '#server/world/city-economy/businesses';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { readCity } from '#server/world/cities/repository';
import { readInterests } from '#server/baseball/players/interests';
import { parkDetail } from '#server/world/cities/parks/detail';
import { readParks } from '#server/world/cities/parks/repository';
import { readCityPlayers } from '#server/baseball/players/directory';
import { readPublicCityClubs } from '#server/world/cities/clubs';
export function registerCities(
  app: FastifyInstance,
  db: DatabaseSync,
  ensureRail?: () => Promise<void>,
) {
  app.get<{ Params: { id: string } }>('/api/parks/:id', (request, reply) => {
    const detail = parkDetail(db, request.params.id);
    return detail ?? reply.code(404).send({ error: 'park-not-found' });
  });
  app.get<{ Params: { id: string } }>('/api/civic/:id', (request, reply) => {
    const figure = readCivicFigure(db, request.params.id);
    return figure
      ? publicCivicFigure(figure)
      : reply.code(404).send({ error: 'Civic figure not found.' });
  });
  app.get<{ Params: { id: string } }>('/api/cities/:id/economy', (request, reply) => {
    const city = readCity(db, request.params.id);
    if (!city) return reply.code(404).send({ error: 'city-not-found' });
    const businesses = readPublicBusinesses(db, city.id);
    if (!businesses.length) return reply.code(404).send({ error: 'no-active-businesses' });
    return { city, businesses, timeZone: hostTimeZone() };
  });
  app.get('/api/world/rail', async () => {
    await ensureRail?.();
    return readRailMap(db);
  });
  app.get('/api/world/civic', () => readCivicMap(db));
  app.get('/api/interests', () => readInterests(db));
  app.get<{ Params: { id: string }; Querystring: { page?: string } }>(
    '/api/cities/:id',
    async (request, reply) => {
      const city = readCity(db, request.params.id);
      if (!city) return reply.code(404).send({ error: 'city-not-found' });
      const page = Number(request.query.page ?? 1);
      if (!Number.isSafeInteger(page) || page < 1 || page > 100000)
        return reply.code(400).send({ error: 'invalid-page' });
      const teams = readPublicCityClubs(db, city.id);
      const players = readCityPlayers(db, city, page);
      const playerCount = Number(
        db
          .prepare('SELECT count(*) AS total FROM players WHERE public_known=1 AND hometown_id=?')
          .get(city.id)?.total ?? 0,
      );
      const audience = regionalAudience(db);
      await ensureRail?.();
      return {
        city,
        connections: readCityConnections(db, city.id),
        civicEconomy: {
          audience: Object.fromEntries(teams.map(({ id }) => [id, audience[id] ?? 0])),
          events: readCityEvents(db, city.id, civicDay(Date.now())),
          attendance: readCityAttendance(db, city.id),
        },
        timeZone: hostTimeZone(),
        businessCount: Number(
          db
            .prepare(
              "SELECT count(*) AS count FROM city_businesses WHERE city_id=? AND status='active'",
            )
            .get(city.id)?.count ?? 0,
        ),
        businesses: readPublicBusinesses(db, city.id, 5),
        civicFigures: readCivicFigures(db, city.id).map(publicCivicFigure),
        teams,
        parks: readParks(db, city.id, false),
        players: players.slice(0, 48),
        hasNext: players.length > 48,
        playerCount,
        interests: readInterests(db),
      };
    },
  );
}

function publicCivicFigure({
  id,
  name,
  gender,
  hometown,
  arrival,
  interests,
  portrait,
  influence,
  favorites,
  sourcePlayerId,
}: CivicFigure): PublicCivicFigure {
  return {
    id,
    name,
    gender,
    hometown,
    arrival,
    interests,
    portrait,
    favorites,
    sourcePlayerId,
    influenceLevel: civicInfluenceLevel(influence),
  };
}
