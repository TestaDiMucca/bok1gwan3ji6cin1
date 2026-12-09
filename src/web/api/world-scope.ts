/** Page URLs own their world selection; separate tabs never change a server-wide current world. */
export function worldBasePath(
  pathname = typeof window === 'undefined' ? '' : window.location.pathname,
) {
  return (
    /^\/worlds\/(default|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?=\/|$)/.exec(
      pathname,
    )?.[0] ?? ''
  );
}
export function worldApiPath(path: string, pathname?: string) {
  const base = worldBasePath(pathname);
  if (
    !base ||
    !path.startsWith('/api/') ||
    /^\/api\/(worlds|health|installation)(?:[/?]|$)/.test(path)
  )
    return path;
  return `/api${base}${path.slice(4)}`;
}
export function worldFetch(path: string, init?: RequestInit) {
  return fetch(worldApiPath(path), init);
}
