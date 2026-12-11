import { ClassBadge } from '#components/league/class-badge';
import { BreadcrumbPageHeader, PageLayout, PageHeader } from '#components/layout/page';
import { IdentityMark } from '#components/portraits/appearance';
import { Link, useLocation } from 'react-router';
import { useEffect, type CSSProperties } from 'react';
import { leaguePath, seasonSuffix } from '#api/league-path';
import { LeagueSwitcher } from '#components/league/league-directory';
import { LeagueNavigation } from '#components/league/league-navigation';
import { TeamRecord } from '#components/league/league-labels';
import { LeagueHome } from '#components/league/league-overview';
import { LeagueRoster } from '#components/league/teams/league-roster';
import { TeamManagerSection } from '#components/league/teams/team-manager-section';
import { TeamGames } from '#components/league/league-schedule';
import { LeagueTeams } from '#components/league/teams/league-teams';
import { ReadError } from '#components/league/read-error';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeague, useLeagueDirectory, useLeagueTeam } from '#hooks/use-league';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueOverview, LeagueTeamDetail, SchedulingMode } from '#models/league/league';
import { LeadersContent, PlayerContent, StandingsContent } from './league-stats.tsx';
import { LeagueScheduleView, type ScheduleRoute } from './league-schedule.tsx';
import { EmptyLeagueDirectory } from './league-directory.tsx';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';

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
      <PageLayout className="league-page">
        <PageHeader>
          <h1>{copy.leagueTitle}</h1>
        </PageHeader>
        {!current || result.status === 'loading' ? (
          <LoadingStatus>{copy.loading}</LoadingStatus>
        ) : (
          <ReadError message={copy.error} retry={retry} />
        )}
      </PageLayout>
    );
  }

  const league = result.value;
  if (league === null) {
    return (
      <PageLayout className="league-page">
        <PageHeader>
          <h1>{copy.leagueTitle}</h1>
        </PageHeader>
        {leagueId ? (
          <section className="league-panel league-empty">
            <h2>{copy.leagueNotFound}</h2>
            <Link to="/leagues">{copy.directory}</Link>
          </section>
        ) : (
          <EmptyLeagueDirectory />
        )}
      </PageLayout>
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
    <PageLayout className="league-page" accent={league.accent}>
      <LeagueHeading league={league} route={route} />
      <LeagueNavigation
        active={route.kind === 'team' || route.kind === 'player' ? 'teams' : route.kind}
        hasSchedule={league.season.schedulePublished}
      />
      <LeaguePanels league={league} route={route} switchingSeason={switchingSeason} />
    </PageLayout>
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
  if (switchingSeason) return <LoadingStatus>{copy.loading}</LoadingStatus>;
  return (
    <>
      {league.season.progress?.state === 'paused' && (
        <p role="alert" className="league-status">
          {copy.runnerPaused}
        </p>
      )}
      {route.kind === 'overview' && <LeagueHome league={league} />}
      {route.kind === 'teams' && <LeagueTeams divisions={league.divisions} />}
      {route.kind === 'team' && (
        <TeamContent teamId={route.teamId} mode={league.season.mode} standalone={false} />
      )}
      {route.kind === 'player' && <PlayerContent playerId={route.playerId} league={league} />}
    </>
  );
}

function LeagueHeading({ league, route }: { league: LeagueOverview; route: LeagueRoute }) {
  const panel = leaguePanelPath(route);
  const { result } = useLeagueDirectory();
  const team =
    route.kind === 'team'
      ? league.divisions.flatMap(({ teams }) => teams).find(({ id }) => id === route.teamId)
      : undefined;
  const ancestors = [{ href: '/leagues', label: copy.directory }];
  const breadcrumb =
    route.kind === 'player'
      ? undefined
      : route.kind === 'overview'
        ? { links: ancestors, current: league.name }
        : {
            links: [
              ...ancestors,
              {
                href: leaguePath(league.id, seasonSuffix(league.season.number)),
                label: league.name,
              },
              ...(route.kind === 'team'
                ? [
                    {
                      href: leaguePath(league.id, `/teams${seasonSuffix(team?.seasonNumber)}`),
                      label: copy.teams,
                    },
                  ]
                : []),
            ],
            current: route.kind === 'team' ? (team?.name ?? copy.loadingTeam) : copy[route.kind],
          };
  const contents = (
    <div className="league-context-heading-content">
      <div>
        <h1 className="portrait-identity">
          <IdentityMark kind="league" identity={league} />
          {league.name}
          <ClassBadge classification={league.classification} />
        </h1>
        {league.motto && <p className="entity-motto">{league.motto}</p>}
      </div>
      {result.status === 'ready' && result.value && (
        <LeagueSwitcher leagues={result.value} activeId={league.id} panel={panel} />
      )}
    </div>
  );
  return breadcrumb ? (
    <BreadcrumbPageHeader
      className="league-context-heading"
      links={breadcrumb.links}
      current={breadcrumb.current}
    >
      {contents}
    </BreadcrumbPageHeader>
  ) : (
    <PageHeader className="league-context-heading">{contents}</PageHeader>
  );
}

export function TeamContent({
  teamId,
  mode,
  standalone,
}: {
  teamId: string;
  mode: SchedulingMode;
  standalone: boolean;
}) {
  const { result, retry } = useLeagueTeam(teamId);
  const detail = result.status === 'ready' ? result.value : undefined;
  const name = detail?.team.name;
  const breadcrumbCurrent =
    result.status === 'error'
      ? copy.teamError
      : result.status === 'ready'
        ? (name ?? copy.teamNotFound)
        : copy.loadingTeam;

  useEffect(() => {
    if (name) document.title = copy.pageTitle(name);
  }, [name]);

  const header = (
    <TeamPageHeader
      detail={detail ?? undefined}
      current={breadcrumbCurrent}
      standalone={standalone}
    />
  );
  if (result.status === 'loading')
    return (
      <>
        {header}
        <LoadingStatus>{copy.loadingTeam}</LoadingStatus>
      </>
    );
  if (result.status === 'error')
    return (
      <>
        {header}
        <ReadError message={copy.teamError} retry={retry} />
      </>
    );
  if (!detail) {
    return (
      <>
        {header}
        <div className="league-panel league-empty">
          <h2>{copy.teamNotFound}</h2>
          <p>{copy.teamNotFoundHelp}</p>
        </div>
      </>
    );
  }

  return (
    <>
      {header}
      <div className="league-sections">
        {detail.nextGames.length > 0 && (
          <TeamGames
            teamId={detail.team.id}
            games={detail.nextGames}
            mode={mode}
            seasonNumber={detail.team.seasonNumber}
            showSchedule
          />
        )}
        {detail.recentResults.length > 0 && (
          <TeamGames
            teamId={detail.team.id}
            games={detail.recentResults}
            mode={mode}
            seasonNumber={detail.team.seasonNumber}
            showSchedule={detail.nextGames.length === 0}
            final
          />
        )}
        <LeagueRoster detail={detail} />
        {detail.manager && <TeamManagerSection manager={detail.manager} />}
      </div>
    </>
  );
}

function TeamPageHeader({
  detail,
  current,
  standalone,
}: {
  detail?: LeagueTeamDetail;
  current: string;
  standalone: boolean;
}) {
  const Heading = standalone ? 'h1' : 'h2';
  return (
    <PageHeader detail>
      {detail ? (
        <>
          <div className="team-heading-row">
            <Heading
              className="management-club-name portrait-identity"
              style={
                {
                  '--club-color': detail.team.primaryColor,
                  '--club-accent': detail.team.secondaryColor,
                } as CSSProperties
              }
            >
              <IdentityMark kind="club" identity={detail.team} />
              {detail.team.name} <ClassBadge classification={detail.team.classification} />{' '}
              <TeamRecord record={detail.team.record} />
            </Heading>
            <p className="team-venue">
              {detail.team.cityId ? (
                <Link to={`/cities/${encodeURIComponent(detail.team.cityId)}`}>
                  {detail.team.location}
                </Link>
              ) : (
                detail.team.location
              )}
              {copy.venueSeparator}
              {detail.park}
            </p>
          </div>
          {detail.team.motto && <p className="entity-motto">{detail.team.motto}</p>}
        </>
      ) : (
        <Heading>{current}</Heading>
      )}
    </PageHeader>
  );
}

function leaguePanelPath(route: LeagueRoute) {
  return route.kind === 'overview'
    ? ''
    : route.kind === 'team' || route.kind === 'player'
      ? '/teams'
      : `/${route.kind}`;
}
