import { Baseball, Construction } from 'lucide-react';
import { statsCopy } from '#copy/en/statistics';
import { useCallback, useEffect } from 'react';
import { usePollingRead } from '#hooks/use-polling-read';
import { readAppStatus } from '#api/app-status';
import { worldBasePath } from '#api/world-scope';
import type { WorldSummary } from '#models/world';
import { worldCopy } from '#copy/en/worlds';
import { Link, useLocation } from 'react-router';
import { managementCopy } from '#copy/en/management';
import { useEditorSession } from '#components/management/session';
import { SiteMenu } from '#components/ui/menu-controls';
import { useManagementWrite } from '#hooks/use-management';
import { leagueCopy as copy } from '#copy/en/league';
import { exhibitionCopy } from '#copy/en/exhibition';
import '#styles/controls/site-header.css';
import { Notify } from '#components/ui/notify';
import { settingsCopy } from '#copy/en/settings';
import { PollingNotice } from '#components/league/polling-notice';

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
  const currentWorldName =
    worlds.result.status === 'ready'
      ? worlds.result.value?.find(({ id }) => id === currentWorld)?.name
      : undefined;
  useEffect(() => {
    if (worlds.result.status !== 'ready' || !worlds.result.value) return;
    if (worlds.result.value.some(({ id }) => id === currentWorld)) return;
    if (
      !worldBasePath() &&
      ['/manage', '/admin', '/admin/accounts', '/settings', '/sign-in'].includes(pathname)
    )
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
          <div className="site-branding">
            <SiteWordmark home={home} />
            <CurrentWorldLabel name={currentWorldName} />
          </div>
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
              to="/teams"
              aria-current={pageCurrent(pathname, '/teams')}
            >
              {copy.teams}
            </Link>
            <Link
              className="site-utility"
              to="/scores"
              aria-current={pageCurrent(pathname, '/scores')}
            >
              {copy.scores}
            </Link>
            <Link
              className="site-utility"
              to="/players"
              aria-current={pageCurrent(pathname, '/players')}
            >
              {copy.players}
            </Link>
            <Link
              className="site-utility"
              to="/stats"
              aria-current={pageCurrent(pathname, '/stats')}
            >
              {statsCopy.title}
            </Link>
            <Link
              className="site-utility"
              to="/world"
              aria-current={pageCurrent(pathname, '/world')}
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
              exhibitionSingleLabel={exhibitionCopy.single}
              exhibitionTournamentLabel={exhibitionCopy.tournament}
              exhibitionCurrent={exhibition}
              exhibitionTournamentCurrent={pathname === '/exhibition/tournament'}
              manageLabel={session ? managementCopy.manage : undefined}
              settingsLabel={settingsCopy.settings}
              settingsCurrent={pathname === '/settings'}
              signInLabel={session ? undefined : managementCopy.signIn}
              signInCurrent={pathname === '/sign-in'}
              current={managing}
              pending={form.pending}
              signOutLabel={managementCopy.signOut}
              signOut={session ? () => void signOut() : undefined}
            />
          </nav>
          <Notify kind="error" message={form.error ?? undefined} />
        </div>
      </header>
      <PollingNotice stale={worlds.stale} lastUpdated={worlds.lastUpdated} retry={worlds.retry} />
    </>
  );
}

function SiteWordmark({ home }: { home: boolean }) {
  const appStatus = usePollingRead(readAppStatus, 30000);
  return (
    <>
      <Link className="site-wordmark" to="/" aria-current={home ? 'page' : undefined}>
        {appStatus.result.status === 'ready' && appStatus.result.value?.maintenanceMode && (
          <span role="img" aria-label={copy.maintenanceMode} title={copy.maintenanceMode}>
            <Construction size={18} aria-hidden="true" />
          </span>
        )}
        {copy.brand}
      </Link>
      {appStatus.result.status === 'error' && (
        <p role="alert">
          {copy.appStatusError}{' '}
          <button type="button" onClick={appStatus.retry}>
            {copy.retry}
          </button>
        </p>
      )}
    </>
  );
}

function CurrentWorldLabel({ name }: { name: string | undefined }) {
  if (!name) return null;
  return (
    <span className="site-world-label">
      <Baseball size={14} aria-hidden="true" />
      <span>{name}</span>
    </span>
  );
}

function pageCurrent(pathname: string, destination: string) {
  return pathname === destination ? ('page' as const) : undefined;
}
