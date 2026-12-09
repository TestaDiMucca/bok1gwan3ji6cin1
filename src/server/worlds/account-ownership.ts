import type { DatabaseSync } from 'node:sqlite';

interface Ownership {
  readonly catalog: DatabaseSync;
  readonly worldId: string;
}
const ownership = new WeakMap<DatabaseSync, Ownership>();

export function bindWorldAccounts(world: DatabaseSync, catalog: DatabaseSync, worldId: string) {
  ownership.set(world, { catalog, worldId });
}
export function accountDatabase(world: DatabaseSync) {
  return ownership.get(world)?.catalog ?? world;
}
export function mayEditWorld(world: DatabaseSync, accountId: string, role: string): boolean {
  const binding = ownership.get(world);
  return (
    role === 'admin' ||
    !binding ||
    Boolean(
      binding.catalog
        .prepare('SELECT 1 FROM world_editors WHERE world_id=? AND account_id=?')
        .get(binding.worldId, accountId),
    )
  );
}
export function grantCreatedEditor(world: DatabaseSync, accountId: string) {
  const binding = ownership.get(world);
  if (binding?.worldId)
    binding.catalog
      .prepare('INSERT INTO world_editors(world_id,account_id) VALUES(?,?) ON CONFLICT DO NOTHING')
      .run(binding.worldId, accountId);
}
