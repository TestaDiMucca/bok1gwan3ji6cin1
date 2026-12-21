import { runAdminTask } from '#server/infrastructure/workers/admin-runner';
import { WorldMapValidationError } from '#errors/custom-errors';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { openInstallation } from '#server/world/lifecycle/installation';
import type { worldRuntimeManager } from '#server/world/lifecycle/runtime';
import { addCatalogWorld, catalogWorlds } from '#server/world/lifecycle/catalog';
import { listAccounts } from '#server/application/management/accounts';
import { requireSession } from '#server/web/routes/management/auth';
import { invalid, missing, object, validateText } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { onLand } from '#helpers/world-map';
import { cityTiers, type CityTier } from '#models/world-enrichment';
import type { WorldDraftCity } from '#models/world';
import type { WorldMapData } from '#models/world-map';
export function registerWorldAdministration(
  app: FastifyInstance,
  installation: ReturnType<typeof openInstallation>,
  manager: ReturnType<typeof worldRuntimeManager>,
  auth: DatabaseSync,
) {
  const path = '/api/installation';
  const visible = () =>
    catalogWorlds(installation.catalog)
      .filter((world) => world.status !== 'deleting' && manager.get(world.id))
      .map((world) => ({
        ...world,
        name: String(
          manager.get(world.id)?.context.database.prepare('SELECT name FROM world_settings').get()
            ?.name ?? world.name,
        ),
      }));
  app.get('/api/worlds', visible);
  app.get(path, (req) => {
    requireSession(auth, req, true);
    return {
      worlds: visible(),
      accounts: listAccounts(auth),
      grants: installation.catalog
        .prepare('SELECT world_id AS worldId,account_id AS accountId FROM world_editors')
        .all(),
    };
  });
  app.post(`${path}/world-map/preview`, async (req, reply) => {
    requireSession(auth, req, true);
    try {
      return await runAdminTask({ kind: 'map', svg: object(req.body).svg });
    } catch (error) {
      if (error instanceof WorldMapValidationError)
        return reply.code(400).send({ error: error.message, preview: error.preview });
      throw error;
    }
  });
  app.post(`${path}/worlds`, async (req, reply) => {
    requireSession(auth, req, true);
    const input = object(req.body);
    const name = validateText(input.name, 'world name');
    const seed = Number(input.seed);
    if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
      invalid('Choose a whole-number seed from 0 to 4294967295.');
    const generateCities = input.generateCities === undefined ? true : input.generateCities;
    if (typeof generateCities !== 'boolean')
      invalid('Choose whether to generate additional cities automatically.');
    const map =
      input.svg === undefined ? undefined : await runAdminTask({ kind: 'map', svg: input.svg });
    const cities = worldCities(input.cities, map);
    const world = addCatalogWorld(installation.catalog, name, seed);
    try {
      await manager.openNew(world, map, cities, generateCities);
    } catch (error) {
      await manager.remove(world.id);
      throw error;
    }
    app.log.debug(
      { operation: 'world-create', event: 'completed', worldId: world.id, worldName: world.name },
      'World created.',
    );
    return reply.code(201).send(world);
  });
  app.put<{ Params: { id: string } }>(`${path}/worlds/:id/editors`, (req) => {
    requireSession(auth, req, true);
    if (!visible().some((world) => world.id === req.params.id)) missing('World not found.');
    const input = object(req.body).editors;
    if (
      !Array.isArray(input) ||
      input.some(
        (id) =>
          typeof id !== 'string' ||
          !installation.catalog
            .prepare("SELECT 1 FROM accounts WHERE id=? AND role='editor'")
            .get(id),
      )
    )
      invalid('Choose existing editor accounts.');
    inTransaction(installation.catalog, () => {
      installation.catalog.prepare('DELETE FROM world_editors WHERE world_id=?').run(req.params.id);
      for (const id of new Set(input))
        installation.catalog
          .prepare('INSERT INTO world_editors(world_id,account_id) VALUES(?,?)')
          .run(req.params.id, id);
    });
    return { saved: true };
  });
  for (const action of ['pause', 'resume'] as const)
    app.post<{ Params: { id: string } }>(`${path}/worlds/:id/${action}`, async (req) => {
      requireSession(auth, req, true);
      await manager[action](req.params.id);
      return { saved: true };
    });
  app.delete<{ Params: { id: string } }>(`${path}/worlds/:id`, async (req, reply) => {
    requireSession(auth, req, true);
    const world =
      visible().find((value) => value.id === req.params.id) ??
      catalogWorlds(installation.catalog).find(
        (value) => value.id === req.params.id && value.status === 'deleting',
      );
    if (!world) missing('World not found.');
    if (object(req.body).confirmation !== world.name)
      invalid('Type the world name to confirm deletion of all its data and leagues.');
    installation.catalog.prepare('UPDATE worlds SET name=? WHERE id=?').run(world.name, world.id);
    await manager.remove(world.id);
    return reply.code(204).send();
  });
}

function worldCities(input: unknown, map?: WorldMapData): WorldDraftCity[] | undefined {
  if (input === undefined) return undefined;
  if (!Array.isArray(input) || input.length > 256) invalid('Choose up to 256 cities.');
  const cities = input.map((value) => {
    const city = object(value);
    if (
      !Number.isSafeInteger(city.x) ||
      !Number.isSafeInteger(city.y) ||
      !onLand(Number(city.x), Number(city.y), map?.land)
    )
      invalid('Choose a location on land.');
    if (!cityTiers.includes(city.tier as CityTier)) invalid('Choose a valid city rank.');
    return {
      name: validateText(city.name, 'city name'),
      x: Number(city.x),
      y: Number(city.y),
      tier: city.tier as CityTier,
    };
  });
  if (new Set(cities.map(({ name }) => name.toLocaleLowerCase('en'))).size !== cities.length)
    invalid('City names must be distinct.');
  if (new Set(cities.map(({ x, y }) => `${x},${y}`)).size !== cities.length)
    invalid('Choose a different location for each city.');
  return cities;
}
