import { parseWorldMap } from '#server/worlds/world-map';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { openInstallation } from '#server/worlds/installation';
import type { worldRuntimeManager } from '#server/worlds/runtime';
import { addCatalogWorld, catalogWorlds } from '#server/worlds/catalog';
import { listAccounts } from '#server/management/accounts';
import { requireSession } from '#server/routes/management/auth';
import { invalid, missing, object, validateText } from '#server/management/errors';
import { inTransaction } from '#server/storage/database';
export function registerWorldAdministration(
  app: FastifyInstance,
  installation: ReturnType<typeof openInstallation>,
  manager: ReturnType<typeof worldRuntimeManager>,
  auth: DatabaseSync,
) {
  const path = '/api/installation';
  const visible = () =>
    catalogWorlds(installation.catalog)
      .filter((world) => world.status !== 'deleting')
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
  app.post(`${path}/world-map/preview`, (req) => {
    requireSession(auth, req, true);
    return parseWorldMap(object(req.body).svg);
  });
  app.post(`${path}/worlds`, async (req, reply) => {
    requireSession(auth, req, true);
    const input = object(req.body);
    const name = validateText(input.name, 'world name');
    const seed = Number(input.seed);
    if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
      invalid('Choose a whole-number seed from 0 to 4294967295.');
    const map = input.svg === undefined ? undefined : parseWorldMap(input.svg);
    const world = addCatalogWorld(installation.catalog, name, seed);
    try {
      await manager.open(installation.open(world, map));
    } catch (error) {
      await manager.remove(world.id);
      throw error;
    }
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
