import { ManageUmpirePage, ManageUmpiresPage } from '#pages/manage/umpires';
import { ParkPage } from '#pages/directory/park';
import { ManageParkPage } from '#pages/manage/manage-park';
import { CityEconomyPage } from '#pages/directory/city-economy';
import { StatsPage } from '#pages/statistics/stats';
import { ScrubPage } from '#pages/scrub/scrub';
import { ManageScrubPage } from '#pages/scrub/manage-scrub';
import { CityPage } from '#pages/directory/city';
import { CivicPage } from '#pages/directory/civic';
import { worldBasePath } from '#api/world-scope';
import { WorldPlayerPage } from '#pages/directory/player';

import { ManagerPage } from '#pages/directory/manager';
import { CoachPage } from '#pages/directory/coach';
import { UmpirePage } from '#pages/directory/umpire';

import { lazy, StrictMode, Suspense, useEffect } from 'react';
import {
  createBrowserRouter,
  Navigate,
  Route,
  RouterProvider,
  Routes,
  useLocation,
  useParams,
} from 'react-router';
import { createRoot } from 'react-dom/client';
import type { SavedGameRoute } from '#api/exhibition';
import { RequireEditor, SessionProvider } from '#components/management/session';
import { SignInPage } from '#pages/sign-in';

import { AccountsPage, ManageHome, InstallationAdminPage } from '#pages/manage/manage';

import { RouteRecovery } from '#components/navigation/route-recovery';
import { SiteHeader } from '#components/navigation/site-header';
import { exhibitionCopy } from '#copy/en/exhibition';
import { leagueCopy } from '#copy/en/league';
import { LeagueScope } from '#hooks/use-league-scope';
import { ExhibitionPage } from '#pages/exhibition';
import { HomePage } from '#pages/home';
import { TeamPage, TeamsPage } from '#pages/directory/teams';
import { PlayersPage } from '#pages/directory/players';
import { LeaguePage, type LeagueRoute } from '#pages/league/league';
import { LeagueDirectoryPage } from '#pages/league/league-directory';
import { ScoresPage } from '#pages/scores';
import { ExhibitionTournamentPage } from '#pages/playoffs';
import { ExhibitionScenariosPage } from '#pages/scenarios';
import { slatesPerPage } from '#models/league/league';
import '#styles/tokens.css';
import '#styles/base.css';
import { AppToaster } from '#components/ui/notify';
import { LoadingStatus } from '#components/ui/loading-status';
import { ThemeProvider } from '#hooks/use-theme';
import { SettingsPage } from '#pages/settings';
import { SiteConnectionProvider } from '#hooks/use-site-connection';

const ManageCivicPage = lazy(() =>
  import('#pages/world/manage-civic').then((module) => ({ default: module.ManageCivicPage })),
);
const ManageManagerPage = lazy(() =>
  import('#pages/manage/manage-manager').then((module) => ({ default: module.ManageManagerPage })),
);
const ManageManagersPage = lazy(() =>
  import('#pages/manage/manage-managers').then((module) => ({
    default: module.ManageManagersPage,
  })),
);
const ManageCoachesPage = lazy(() =>
  import('#pages/manage/coaches').then((module) => ({ default: module.ManageCoachesPage })),
);
const ManagePresidentsPage = lazy(() =>
  import('#pages/manage/presidents').then((module) => ({ default: module.ManagePresidentsPage })),
);
const ManageCoachPage = lazy(() =>
  import('#pages/manage/coaches').then((module) => ({ default: module.ManageCoachPage })),
);
const WorldPage = lazy(() =>
  import('#pages/world').then((module) => ({ default: module.WorldPage })),
);
const ManageTeamPage = lazy(() =>
  import('#pages/manage/manage-teams').then((module) => ({ default: module.ManageTeamPage })),
);
const ManageTeamsPage = lazy(() =>
  import('#pages/manage/manage-teams').then((module) => ({ default: module.ManageTeamsPage })),
);
const ManageCityPage = lazy(() =>
  import('#pages/manage/manage-city').then((module) => ({ default: module.ManageCityPage })),
);
const ManageFarmsPage = lazy(() =>
  import('#pages/manage/manage-farms').then((module) => ({ default: module.ManageFarmsPage })),
);
const PortraitPreviewPage = lazy(() =>
  import('./pages/portrait-preview.tsx').then(({ PortraitPreviewPage }) => ({
    default: PortraitPreviewPage,
  })),
);
const ManageLeaguesPage = lazy(() =>
  import('#pages/manage/manage-leagues').then(({ ManageLeaguesPage }) => ({
    default: ManageLeaguesPage,
  })),
);
const ManageLeaguePage = lazy(() =>
  import('#pages/manage/manage-leagues').then(({ ManageLeaguePage }) => ({
    default: ManageLeaguePage,
  })),
);
const ManagePlayersPage = lazy(() =>
  import('#pages/manage/manage-players').then(({ ManagePlayersPage }) => ({
    default: ManagePlayersPage,
  })),
);
const ManagePlayerPage = lazy(() =>
  import('#pages/manage/manage-player').then(({ ManagePlayerPage }) => ({
    default: ManagePlayerPage,
  })),
);
const OffseasonSimulatorPage = lazy(() =>
  import('#pages/manage/offseason-simulator/page').then(({ OffseasonSimulatorPage }) => ({
    default: OffseasonSimulatorPage,
  })),
);

const root = document.getElementById('root');
if (!root) throw new Error('The app root is missing.');

const router = createBrowserRouter(
  [
    {
      path: '*',
      element: (
        <SessionProvider>
          <SiteConnectionProvider>
            <App />
            <AppToaster />
          </SiteConnectionProvider>
        </SessionProvider>
      ),
    },
  ],
  { basename: worldBasePath() || '/' },
);
createRoot(root).render(
  <StrictMode>
    <RouteRecovery resetKey="application" application>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </RouteRecovery>
  </StrictMode>,
);

function App() {
  const location = useLocation();
  const pathname = location.pathname.replace(/\/+$/, '');
  const scoped = /^\/leagues\/([^/]+)(\/.*)?$/.exec(pathname);
  const leagueId = scoped?.[1];
  const leaguePathname = scoped ? `/league${scoped[2] ?? ''}` : pathname;
  const home = pathname === '';
  const directory = pathname === '/leagues';
  const exhibition = pathname === '/exhibition';
  const tournament = pathname === '/exhibition/tournament';
  const scenarios = pathname === '/exhibition/scenarios';
  const game = gameRoute(leaguePathname, leagueId);
  const route = leagueRoute(leaguePathname, location.search);
  const inExhibition = exhibition ? 'page' : exhibitionLocation(pathname) ? 'location' : undefined;
  const view = spectatorView({ scenarios, tournament, exhibition, game, home, directory, route });
  useEffect(() => {
    document.title = exhibition ? exhibitionCopy.documentTitle : leagueCopy.brand;
  }, [exhibition]);
  return (
    <LeagueScope.Provider value={leagueId}>
      <SiteHeader exhibition={inExhibition} directory={directory} home={home} />
      <RouteRecovery resetKey={location.pathname + location.search}>
        <Suspense fallback={<LoadingStatus>{leagueCopy.loading}</LoadingStatus>}>
          <Routes>
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/scores" element={<ScoresPage />} />
            <Route path="/scrub" element={<ScrubPage />} />
            <Route path="/scrub/players" element={<ScrubPage />} />
            <Route path="/teams" element={<TeamsPage />} />
            <Route path="/teams/:id" element={<TeamPage />} />
            <Route path="/managers/:id" element={<ManagerPage />} />
            <Route path="/coaches/:id" element={<CoachPage />} />
            <Route path="/umpires/:id" element={<UmpirePage />} />
            <Route path="/players" element={<PlayersPage />} />
            <Route path="/player/:id" element={<WorldPlayerPage />} />
            <Route path="/players/:id" element={<ProfileRedirect kind="player" />} />
            <Route path="/league/teams/:id" element={<ProfileRedirect kind="team" />} />
            <Route path="/leagues/:league/teams/:id" element={<ProfileRedirect kind="team" />} />
            <Route path="/league/players/:id" element={<ProfileRedirect kind="player" />} />
            <Route
              path="/leagues/:league/players/:id"
              element={<ProfileRedirect kind="player" />}
            />
            <Route path="/cities/:id" element={<CityPage />} />
            <Route path="/parks/:id" element={<ParkPage />} />
            <Route path="/civic/:id" element={<CivicPage />} />
            <Route path="/cities/:id/economy" element={<CityEconomyPage />} />
            <Route path="/exhibition/portraits" element={<PortraitPreviewPage />} />
            <Route path="/world" element={<WorldPage />} />
            <Route path="/world/rail" element={<RailRedirect />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/sign-in" element={<SignInPage />} />
            <Route element={<RequireEditor admin />}>
              <Route path="/manage/scrub" element={<ManageScrubPage />} />
              <Route path="/manage/world" element={<WorldPage editing />} />
              <Route path="/manage/world/civic" element={<ManageCivicPage />} />
              <Route path="/manage/characters/civic" element={<ManageCivicPage />} />
              <Route path="/manage/farms" element={<ManageFarmsPage />} />
              <Route path="/manage/world/cities/:id" element={<ManageCityPage />} />
              <Route path="/manage/world/cities/:id/parks/:parkId" element={<ManageParkPage />} />
              <Route path="/admin" element={<InstallationAdminPage />} />
              <Route path="/manage/world/settings" element={<Navigate to="/admin" replace />} />
              {import.meta.env.DEV && (
                <Route path="/manage/offseason-simulator" element={<OffseasonSimulatorPage />} />
              )}
              <Route path="/manage/managers" element={<ManageManagersPage />} />
              <Route path="/manage/managers/:id" element={<ManageManagerPage />} />
              <Route path="/manage/coaches" element={<ManageCoachesPage />} />
              <Route path="/manage/characters/presidents" element={<ManagePresidentsPage />} />
              <Route path="/manage/characters/umpires" element={<ManageUmpiresPage />} />
              <Route path="/manage/characters/umpires/:id" element={<ManageUmpirePage />} />
              <Route path="/manage/coaches/:id" element={<ManageCoachPage />} />
              <Route path="/admin/accounts" element={<AccountsPage />} />
            </Route>
            <Route element={<RequireEditor />}>
              <Route path="/manage" element={<ManageHome />} />
              <Route path="/manage/leagues" element={<ManageLeaguesPage />} />
              <Route path="/manage/leagues/:id" element={<ManageLeaguePage />} />
              <Route
                path="/manage/characters"
                element={<Navigate to="/manage/players" replace />}
              />
              <Route path="/manage/players" element={<ManagePlayersPage />} />
              <Route
                path="/manage/players/bulk"
                element={<Navigate to="/manage/players" replace />}
              />
              <Route path="/manage/players/:player" element={<ManagePlayerPage />} />
              <Route path="/manage/teams" element={<ManageTeamsPage />} />
              <Route path="/manage/teams/:id" element={<ManageTeamPage />} />
              <Route path="/manage/teams/:id/players/:player" element={<ManagePlayerPage />} />
            </Route>
            <Route path="*" element={view} />
          </Routes>
        </Suspense>
      </RouteRecovery>
    </LeagueScope.Provider>
  );
}

function RailRedirect() {
  const { search } = useLocation();
  const city = new URLSearchParams(search).get('city');
  return (
    <Navigate replace to={city ? `/cities/${encodeURIComponent(city)}` : '/world?transit=1'} />
  );
}

function ProfileRedirect({ kind }: { kind: 'team' | 'player' }) {
  const { id = '', league } = useParams();
  const { search, hash } = useLocation();
  const query = new URLSearchParams(search);
  if (kind === 'team' && league && query.has('season')) query.set('league', league);
  const suffix = query.size ? `?${query}` : '';
  return (
    <Navigate
      replace
      to={`/${kind === 'team' ? 'teams' : 'player'}/${encodeURIComponent(id)}${suffix}${hash}`}
    />
  );
}

function exhibitionLocation(pathname: string) {
  return pathname.startsWith('/exhibition/');
}

function spectatorView({
  scenarios,
  tournament,
  exhibition,
  game,
  home,
  directory,
  route,
}: {
  scenarios: boolean;
  tournament: boolean;
  exhibition: boolean;
  game?: SavedGameRoute;
  home: boolean;
  directory: boolean;
  route: LeagueRoute;
}) {
  if (scenarios) return <ExhibitionScenariosPage />;
  if (tournament) return <ExhibitionTournamentPage />;
  if (exhibition || game) return <ExhibitionPage key={game?.id ?? 'exhibition'} game={game} />;
  if (home) return <HomePage />;
  if (directory) return <LeagueDirectoryPage />;
  return <LeaguePage route={route} />;
}

function gameRoute(path: string, leagueId?: string): SavedGameRoute | undefined {
  const scenario = /^\/exhibition\/scenarios\/([^/]+)$/.exec(path);
  if (scenario) return { source: 'scenario', id: scenario[1] };
  const match = /^\/(league|exhibition\/tournament)\/games\/([^/]+)$/.exec(path);
  if (match)
    return { source: match[1] === 'league' ? 'league' : 'tournament', id: match[2], leagueId };
}

function leagueRoute(path: string, search: string): LeagueRoute {
  if (path === '/league/schedule' || path === '/league/playoffs') {
    return scheduleRoute(path, search);
  }
  if (path === '/league/standings') return { kind: 'standings' };
  if (path === '/league/leaders') return { kind: 'leaders' };
  if (path === '/league/other') return { kind: 'other' };
  const player = /^\/league\/players\/([^/]+)$/.exec(path);
  if (player) return { kind: 'player', playerId: player[1] };
  if (path === '/league/teams') return { kind: 'teams' };
  const match = /^\/league\/teams\/([^/]+)$/.exec(path);
  if (match) return { kind: 'team', teamId: match[1] };
  return { kind: 'overview' };
}

function scheduleRoute(path: string, search: string): LeagueRoute {
  const query = new URLSearchParams(search);
  const view = query.get('view');
  const page = query.get('page');
  const slate = query.get('slate');
  const olderPage = view === null && slate === null && page !== null;
  return {
    kind: 'schedule',
    playoffs: path === '/league/playoffs' || query.get('panel') === 'playoffs',
    hotStove: query.get('panel') === 'hot-stove',
    explicitView: ['view', 'page', 'slate', 'team', 'panel', 'layout'].some((key) =>
      query.has(key),
    ),
    page: olderPage ? null : page,
    slate: olderPage ? String((Number(page) - 1) * slatesPerPage + 1) : slate,
    team: query.get('team'),
    layout:
      query.get('layout') === 'calendar'
        ? 'calendar'
        : query.get('layout') === 'list'
          ? 'list'
          : 'gameday',
    view: view === 'past' || view === 'upcoming' ? view : 'current',
  };
}
