import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { readCity } from '#server/cities/repository';
import { readInterests } from '#server/players/interests';
import { readParks } from '#server/cities/parks/repository';
import { readCityPlayers } from '#server/players/directory';
import type { PlayerClub } from '#models/player-directory';
export function registerCities(app: FastifyInstance, db: DatabaseSync) {
  app.get('/api/interests', () => readInterests(db));
  app.get<{ Params: { id: string }; Querystring: { page?: string } }>(
    '/api/cities/:id',
    (request, reply) => {
      const city = readCity(db, request.params.id);
      if (!city) return reply.code(404).send({ error: 'city-not-found' });
      const page = Number(request.query.page ?? 1);
      if (!Number.isSafeInteger(page) || page < 1 || page > 100000)
        return reply.code(400).send({ error: 'invalid-page' });
      const teams = db
        .prepare(
          `SELECT t.id,t.name,t.primary_color AS primaryColor,t.secondary_color AS secondaryColor,l.id AS leagueId,l.name AS leagueName,l.logo_id AS leagueLogo,l.color AS leagueColor
      FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.city_id=?
      AND EXISTS(SELECT 1 FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id WHERE sc.team_id=t.id AND s.schedule_published=1) ORDER BY t.name,t.id`,
        )
        .all(city.id)
        .map(
          (row) =>
            ({
              id: String(row.id),
              name: String(row.name),
              leagueId: String(row.leagueId),
              primaryColor: String(row.primaryColor),
              secondaryColor: String(row.secondaryColor),
              league: {
                id: String(row.leagueId),
                name: String(row.leagueName),
                logoId: row.leagueLogo as string | null,
                color: String(row.leagueColor),
              },
            }) satisfies PlayerClub,
        );
      const players = readCityPlayers(db, city, page);
      const playerCount = Number(
        db
          .prepare(
            "SELECT count(*) AS total FROM players WHERE coalesce(player ->> '$.hometown',player ->> '$.birthplace.cityId')=?",
          )
          .get(city.id)?.total ?? 0,
      );
      return {
        city,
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
