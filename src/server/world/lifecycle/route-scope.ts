import type { FastifyInstance } from 'fastify';

const routeMethods = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'options', 'all']);
/** Register world-bound handlers once, and give the default world compatible aliases. */
export function worldRoutes(
  app: FastifyInstance,
  worldId: string,
  aliases: boolean,
): FastifyInstance {
  const scoped = (path: string) => {
    if (!path.startsWith('/api/')) throw new Error('World routes must be API paths.');
    return `/api/worlds/${encodeURIComponent(worldId)}${path.slice(4)}`;
  };
  const view = new Proxy(app, {
    get(target, key) {
      if (typeof key === 'string' && routeMethods.has(key))
        return (path: string, ...args: unknown[]) => {
          const method = target[key as 'get'] as (...args: unknown[]) => unknown;
          method.call(target, scoped(path), ...args);
          if (aliases) method.call(target, path, ...args);
          return view;
        };
      if (key === 'register')
        return (
          plugin: (scope: FastifyInstance, options: unknown) => Promise<unknown>,
          options?: unknown,
        ) => {
          return target.register(async (child, opts) => {
            await plugin(worldRoutes(child, worldId, aliases), opts);
          }, options as object);
        };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return view;
}
