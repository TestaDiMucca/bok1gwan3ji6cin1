import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { SavedGameRoute } from '#api/exhibition';
import { SiteHeader } from '#components/navigation/site-header';
import { exhibitionCopy } from '#copy/en/exhibition';
import { leagueCopy } from '#copy/en/league';
import { playoffCopy } from '#copy/en/playoffs';
import { LeagueScope } from '#hooks/use-league-scope';
import { ExhibitionPage } from '#pages/exhibition';
import { HomePage } from '#pages/home';
import { LeaguePage, type LeagueRoute } from '#pages/league';
import { LeagueDirectoryPage } from '#pages/league-directory';
import { ExhibitionTournamentPage } from '#pages/playoffs';
import { ExhibitionScenariosPage } from '#pages/scenarios';
import { slatesPerPage } from '#models/league';
import '#styles/tokens.css';
import '#styles/base.css';

const root = document.getElementById('root');
if (!root) throw new Error('The app root is missing.');

const pathname = window.location.pathname.replace(/\/+$/, '');
const scoped = /^\/leagues\/([^/]+)(\/.*)?$/.exec(pathname);
const leagueId = scoped?.[1];
const leaguePathname = scoped ? `/league${scoped[2] ?? ''}` : pathname;
const home = pathname === '';
const directory = pathname === '/leagues';
const exhibition = pathname === '/exhibition';
const tournament = pathname === '/exhibition/tournament';
const scenarios = pathname === '/exhibition/scenarios';
const game = gameRoute(leaguePathname, leagueId);
const exhibitionArea = exhibition ? 'page' : tournament || scenarios || game?.source === 'tournament' || game?.source === 'scenario' ? 'location' : undefined;
const route = leagueRoute(leaguePathname);
const leagueTitle = { overview: leagueCopy.leagueTitle, teams: leagueCopy.teams, team: leagueCopy.teams, schedule: leagueCopy.schedule,
  standings: leagueCopy.standings, leaders: leagueCopy.leaders, player: leagueCopy.playerStats, playoffs: playoffCopy.title };
const title = tournament ? playoffCopy.tournament : scenarios ? exhibitionCopy.playScenarios : game ? leagueCopy.game : directory ? leagueCopy.directory : leagueTitle[route.kind];
document.title = home ? leagueCopy.brand : exhibition ? exhibitionCopy.documentTitle : leagueCopy.pageTitle(title);

createRoot(root).render(
  <StrictMode>
    <LeagueScope.Provider value={leagueId}>
      <SiteHeader exhibition={exhibitionArea} directory={directory} home={home} />
      {scenarios ? <ExhibitionScenariosPage /> : tournament ? <ExhibitionTournamentPage /> : exhibition || game ? <ExhibitionPage game={game} />
        : home ? <HomePage /> : directory ? <LeagueDirectoryPage /> : <LeaguePage route={route} />}
    </LeagueScope.Provider>
  </StrictMode>,
);

function gameRoute(path: string, leagueId?: string): SavedGameRoute | undefined {
  const scenario = /^\/exhibition\/scenarios\/([^/]+)$/.exec(path);
  if (scenario) return { source: 'scenario', id: scenario[1] };
  const match = /^\/(league|exhibition\/tournament)\/games\/([^/]+)$/.exec(path);
  if (match) return { source: match[1] === 'league' ? 'league' : 'tournament', id: match[2], leagueId };
}

function leagueRoute(path: string): LeagueRoute {
  if (path === '/league/schedule') {
    const query = new URLSearchParams(window.location.search);
    const view = query.get('view');
    const page = query.get('page');
    const slate = query.get('slate');
    const olderPage = view === null && slate === null && page !== null;
    return { kind: 'schedule', page: olderPage ? null : page,
      slate: olderPage ? String((Number(page) - 1) * slatesPerPage + 1) : slate, team: query.get('team'),
      view: view === 'past' || view === 'upcoming' ? view : 'current' };
  }
  if (path === '/league/standings') return { kind: 'standings' };
  if (path === '/league/leaders') return { kind: 'leaders' };
  if (path === '/league/playoffs') return { kind: 'playoffs' };
  const player = /^\/league\/players\/([^/]+)$/.exec(path);
  if (player) return { kind: 'player', playerId: player[1] };
  if (path === '/league/teams') return { kind: 'teams' };
  const match = /^\/league\/teams\/([^/]+)$/.exec(path);
  if (match) return { kind: 'team', teamId: match[1] };
  return { kind: 'overview' };
}
