import { IdentityMark } from '#components/portraits/appearance';
import { Link, useLocation } from 'react-router';
import { useEffect, type CSSProperties } from 'react';
import { leaguePath, seasonSuffix } from '#api/league-path';
import { LeagueSwitcher } from '#components/league/league-directory';
import { LeagueNavigation } from '#components/league/league-navigation';
import { TeamRecord } from '#components/league/league-labels';
import { LeagueHome } from '#components/league/league-overview';
import { LeagueRoster } from '#components/league/teams/league-roster';
import { TeamGames } from '#components/league/league-schedule';
import { LeagueTeams } from '#components/league/teams/league-teams';
import { ReadError } from '#components/league/read-error';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeague, useLeagueDirectory, useLeagueTeam } from '#hooks/use-league';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueOverview, SchedulingMode } from '#models/league/league';
import { LeadersContent, PlayerContent, StandingsContent } from './league-stats.tsx';
import { LeagueScheduleView, type ScheduleRoute } from './league-schedule.tsx';
import { EmptyLeagueDirectory } from './league-directory.tsx';
import '#styles/league.css';

export type LeagueRoute =
  | { kind: 'overview' }
  | { kind: 'teams' }
  | { kind: 'team'; teamId: string }
  | ScheduleRoute
  | { kind: 'standings' }
  | { kind: 'leaders' }
  | { kind: 'player'; playerId: string };

export function LeaguePage({ route }: { route: LeagueRoute }) {
  const leagueId = useLeagueId();
  const { result, retry, current } = useLeague();

  if (result.status !== 'ready' || (!current && result.value?.id !== (leagueId ?? 'continental'))) {
    return (
      <main className="league-page" id="main-content" tabIndex={-1}>
        <header className="league-heading">
          <h1>{copy.leagueTitle}</h1>
        </header>
        {!current || result.status === 'loading' ? (
          <p role="status">{copy.loading}</p>
        ) : (
          <ReadError message={copy.error} retry={retry} />
        )}
      </main>
    );
  }

  const league = result.value;
  if (league === null) {
    return (
      <main className="league-page" id="main-content" tabIndex={-1}>
        <header className="league-heading">
          <h1>{copy.leagueTitle}</h1>
        </header>
        {leagueId ? (
          <section className="league-panel league-empty">
            <h2>{copy.leagueNotFound}</h2>
            <Link to="/leagues">{copy.directory}</Link>
          </section>
        ) : (
          <EmptyLeagueDirectory />
        )}
      </main>
    );
  }

  return <LeagueContent league={league} route={route} switchingSeason={!current} />;
}

function LeagueContent({
  league,
  route,
  switchingSeason,
}: {
  league: LeagueOverview;
  route: LeagueRoute;
  switchingSeason: boolean;
}) {
  const { hash } = useLocation();
  useEffect(() => {
    if (route.kind === 'overview') document.title = copy.pageTitle(league.name);
    if (route.kind === 'teams' && hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [league.name, route.kind, hash]);

  return (
    <main className="league-page" id="main-content" data-accent={league.accent} tabIndex={-1}>
      <LeagueHeading league={league} route={route} />
      <LeagueNavigation
        active={route.kind === 'team' || route.kind === 'player' ? 'teams' : route.kind}
        hasSchedule={league.season.schedulePublished}
      />
      <LeaguePanels league={league} route={route} switchingSeason={switchingSeason} />
    </main>
  );
}

function LeaguePanels({
  league,
  route,
  switchingSeason,
}: {
  league: LeagueOverview;
  route: LeagueRoute;
  switchingSeason: boolean;
}) {
  if (route.kind === 'leaders')
    return <LeadersContent divisions={league.divisions} switchingSeason={switchingSeason} />;
  if (route.kind === 'schedule')
    return <LeagueScheduleView route={route} league={league} switchingSeason={switchingSeason} />;
  if (route.kind === 'standings') return <StandingsContent switchingSeason={switchingSeason} />;
  if (switchingSeason) return <p role="status">{copy.loading}</p>;
  return (
    <>
      {league.season.progress?.state === 'paused' && (
        <p role="alert" className="league-status">
          {copy.runnerPaused}
        </p>
      )}
      {route.kind === 'overview' && <LeagueHome league={league} />}
      {route.kind === 'teams' && (
        <>
          <header className="league-heading league-detail-heading">
            <h2>{copy.teams}</h2>
          </header>
          <LeagueTeams divisions={league.divisions} />
        </>
      )}
      {route.kind === 'team' && <TeamContent teamId={route.teamId} mode={league.season.mode} />}
      {route.kind === 'player' && <PlayerContent playerId={route.playerId} />}
    </>
  );
}

function LeagueHeading({ league, route }: { league: LeagueOverview; route: LeagueRoute }) {
  const panel =
    route.kind === 'overview'
      ? ''
      : route.kind === 'team' || route.kind === 'player'
        ? '/teams'
        : `/${route.kind}`;
  const { result } = useLeagueDirectory();
  return (
    <header className="league-heading league-context-heading">
      <h1 className="portrait-identity">
        <IdentityMark kind="league" identity={league} />
        {league.name}
      </h1>
      {result.status === 'ready' && result.value && (
        <LeagueSwitcher leagues={result.value} activeId={league.id} panel={panel} />
      )}
    </header>
  );
}

function TeamContent({ teamId, mode }: { teamId: string; mode: SchedulingMode }) {
  const leagueId = useLeagueId();
  const { result, retry } = useLeagueTeam(teamId);
  const name = result.status === 'ready' ? result.value?.team.name : undefined;

  useEffect(() => {
    if (name) document.title = copy.pageTitle(name);
  }, [name]);

  if (result.status === 'loading') return <p role="status">{copy.loadingTeam}</p>;
  if (result.status === 'error') return <ReadError message={copy.teamError} retry={retry} />;
  if (result.value === null) {
    return (
      <div className="league-panel league-empty">
        <h2>{copy.teamNotFound}</h2>
        <p>{copy.teamNotFoundHelp}</p>
      </div>
    );
  }

  const detail = result.value;
  return (
    <>
      <header className="league-heading league-detail-heading">
        <Breadcrumb
          links={[
            {
              href: leaguePath(leagueId, `/teams${seasonSuffix(detail.team.seasonNumber)}`),
              label: copy.teams,
            },
          ]}
          current={detail.team.name}
        />
        <h2
          className="management-club-name portrait-identity"
          style={
            {
              '--club-color': detail.team.primaryColor,
              '--club-accent': detail.team.secondaryColor,
            } as CSSProperties
          }
        >
          <IdentityMark kind="club" identity={detail.team} />
          {detail.team.name}
        </h2>
        <p>
          {copy.venue(detail.team.location, detail.park)} <TeamRecord record={detail.team.record} />
        </p>
      </header>
      <div className="league-sections">
        {detail.nextGames.length > 0 && (
          <TeamGames teamId={detail.team.id} games={detail.nextGames} mode={mode} />
        )}
        {detail.recentResults.length > 0 && (
          <TeamGames teamId={detail.team.id} games={detail.recentResults} mode={mode} final />
        )}
        {(detail.nextGames.length > 0 || detail.recentResults.length > 0) && (
          <Link
            to={leaguePath(
              leagueId,
              `/schedule?team=${encodeURIComponent(detail.team.id)}${detail.team.seasonNumber ? `&season=${detail.team.seasonNumber}` : ''}`,
            )}
          >
            {copy.fullTeamSchedule}
          </Link>
        )}
        <LeagueRoster detail={detail} />
      </div>
    </>
  );
}
