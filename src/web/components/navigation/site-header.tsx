import { useCallback, useEffect } from 'react';
import { usePollingRead } from '#hooks/use-polling-read';
import { worldBasePath } from '#api/world-scope';
import type { WorldSummary } from '#models/world';
import { worldCopy } from '#copy/en/worlds';
import { Link, useLocation } from 'react-router';
import { managementCopy } from '#copy/en/management';
import { useEditorSession } from '#components/management/session';
import { SiteMenu } from '#components/ui/menu-controls';
import { useManagementWrite } from '#hooks/use-management';
import { leagueCopy as copy } from '#copy/en/league';
import '#styles/controls/site-header.css';

export function SiteHeader({
  exhibition,
  directory = false,
  home = false,
}: {
  exhibition?: 'page' | 'location';
  directory?: boolean;
  home?: boolean;
}) {
  const { pathname } = useLocation();
  const readWorlds = useCallback(async (signal: AbortSignal): Promise<WorldSummary[]> => {
    const response = await fetch('/api/worlds', { signal });
    if (!response.ok) throw new Error('Worlds could not be loaded.');
    return response.json();
  }, []);
  const worlds = usePollingRead(readWorlds, 30000, true);
  const currentWorld = worldBasePath().split('/')[2] ?? 'default';
  useEffect(() => {
    if (worlds.result.status !== 'ready' || !worlds.result.value) return;
    if (worlds.result.value.some(({ id }) => id === currentWorld)) return;
    if (!worldBasePath() && ['/manage', '/admin', '/admin/accounts', '/sign-in'].includes(pathname))
      return;
    const next = worlds.result.value[0];
    if (next) window.location.replace(`/worlds/${next.id}/world`);
    else window.location.replace('/manage');
  }, [worlds.result, currentWorld, pathname]);
  const league = pathname.startsWith('/scrub') || /^\/(?:league|leagues)(?:\/|$)/.test(pathname);
  const managing = /^\/(?:manage|admin)(?:\/|$)/.test(pathname);
  const { session, setSession } = useEditorSession();
  const form = useManagementWrite();
  async function signOut() {
    const result = await form.write('/api/manage/sign-out', 'POST', undefined);
    if (result.ok) setSession(null);
  }
  return (
    <>
      <a className="site-skip-link" href="#main-content">
        {copy.skipToContent}
      </a>
      <header className="site-header">
        <div className="site-header-inner">
          <Link className="site-wordmark" to="/" aria-current={home ? 'page' : undefined}>
            {copy.brand}
          </Link>
          <nav aria-label={copy.mainNavigation}>
            <Link
              className="site-utility"
              to="/leagues"
              aria-current={directory ? 'page' : league ? 'location' : undefined}
            >
              {copy.directory}
            </Link>
            <Link
              className="site-utility"
              to="/players"
              aria-current={pathname === '/players' ? 'page' : undefined}
            >
              {copy.players}
            </Link>
            <Link
              className="site-utility"
              to="/teams"
              aria-current={pathname === '/teams' ? 'page' : undefined}
            >
              {copy.teams}
            </Link>
            <Link
              className="site-utility"
              to="/world"
              aria-current={pathname === '/world' ? 'page' : undefined}
            >
              {managementCopy.world}
            </Link>
            <SiteMenu
              label={copy.moreMenu}
              worldLabel={worldCopy.worlds}
              worldChoices={
                worlds.result.status === 'ready'
                  ? (worlds.result.value ?? []).map((world) => ({
                      id: world.id,
                      label: `${world.name} · ${worldCopy.status[world.status]}`,
                      href: `/worlds/${world.id}`,
                      selected: world.id === currentWorld,
                    }))
                  : undefined
              }
              exhibitionLabel={copy.exhibition}
              exhibitionCurrent={exhibition}
              manageLabel={managementCopy.manage}
              current={managing}
              pending={form.pending}
              signOutLabel={managementCopy.signOut}
              signOut={session ? () => void signOut() : undefined}
            />
          </nav>
          {form.error && <p role="alert">{form.error}</p>}
        </div>
      </header>
    </>
  );
}
