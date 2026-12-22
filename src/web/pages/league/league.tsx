import { TeamModifierBadges } from '#components/league/teams/team-modifier-badges';
import { EcosystemIcon } from '#components/league/ecosystem-icon';
import { ClassBadge } from '#components/league/class-badge';
import { BreadcrumbPageHeader, PageLayout, PageHeader } from '#components/layout/page';
import { IdentityMark } from '#components/portraits/appearance';
import { Link, useLocation, useSearchParams } from 'react-router';
import { useEffect, useState, type CSSProperties } from 'react';
import { leaguePath, seasonSuffix } from '#api/league-path';
import { LeagueSwitcher } from '#components/league/league-directory';
import { LeagueNavigation } from '#components/league/league-navigation';
import { LeagueHome } from '#components/league/league-overview';
import { LeagueRoster } from '#components/league/teams/league-roster';
import { TeamManagerSection } from '#components/league/teams/team-manager-section';
import { ClubStaff } from '#components/coaching/staff';
import { TeamCohesion } from '#components/league/teams/team-cohesion';
import { TeamGames } from '#components/league/league-schedule';
import { LeagueTeams } from '#components/league/teams/league-teams';
import { TeamStatsSection } from '#components/league/teams/team-stats-section';
import { OffseasonActivity } from '#components/league/offseason-activity';
import { frontOfficeCopy } from '#copy/en/front-office';
import { TeamPerformance } from '#components/league/teams/team-performance';
import { teamPerformanceCopy } from '#copy/en/team-performance';
import { ReadError } from '#components/league/read-error';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeague, useLeagueDirectory, useLeagueTeam } from '#hooks/use-league';
import { LeagueArchive, useLeagueId } from '#hooks/use-league-scope';
import type { LeagueOverview, LeagueTeamDetail, SchedulingMode } from '#models/league/league';
import { LeadersContent, PlayerContent, StandingsContent } from './league-stats.tsx';
import { LeagueScheduleView, type ScheduleRoute } from './league-schedule.tsx';
import { EmptyLeagueDirectory } from './league-directory.tsx';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';
import type { EntityAdminAction } from '#components/management/entity-admin-menu';
import { useManagementWrite } from '#hooks/use-management';
import { managementCopy } from '#copy/en/management';
import { Notify } from '#components/ui/notify';
import { PageNavigation } from '#components/layout/page-navigation';
import { useUrlTab } from '#hooks/use-url-tab';
import { ProfileBio } from '#components/layout/profile-bio';
import { AwardHistory } from '#components/league/award-history';
import { Headlines } from '#components/news/headlines';
import { headlinesCopy } from '#copy/en/headlines';
import { useTeamQuirksAction } from '#components/management/player/team-quirks-action';
import { UmpireSeasonScorecards } from '#components/league/umpire-scorecards';

export type LeagueRoute =
  | { kind: 'overview' }
  | { kind: 'teams' }
  | { kind: 'team'; teamId: string }
  | ScheduleRoute
  | { kind: 'standings' }
  | { kind: 'leaders' }
  | { kind: 'other' }
  | { kind: 'player'; playerId: string };

export function LeaguePage({ route }: { route: LeagueRoute }) {
  const leagueId = useLeagueId();
  const { result, retry, current } = useLeague(route.kind === 'overview');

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
      <LeagueArchive.Provider value={league.season.progress?.state === 'complete'}>
        <LeaguePanels league={league} route={route} switchingSeason={switchingSeason} />
      </LeagueArchive.Provider>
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
      {route.kind === 'other' && (
        <div className="league-sections">
          <UmpireSeasonScorecards leagueId={league.id} season={league.season.number} />
        </div>
      )}
      {route.kind === 'teams' && (
        <div className="league-sections">
          <LeagueTeams divisions={league.divisions} />
          <TeamStatsSection divisions={league.divisions} />
        </div>
      )}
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
  const playback = useManagementWrite();
  const team =
    route.kind === 'team'
      ? league.divisions.flatMap(({ teams }) => teams).find(({ id }) => id === route.teamId)
      : undefined;
  const paused = league.season.progress?.state === 'paused';
  const breadcrumb = leagueBreadcrumb(league, route, team);
  const [playbackStatus, setPlaybackStatus] = useState(false);
  const togglePlayback = () => {
    void playback
      .write(`/api/manage/leagues/${encodeURIComponent(league.id)}/playback`, 'PUT', {
        seasonId: league.season.id,
        paused: !paused,
      })
      .then((result) => {
        if (result.ok) setPlaybackStatus(true);
      });
  };
  const playbackAction = leaguePlaybackAction(league, paused, playback.pending, togglePlayback);
  const contents = (
    <div className="league-context-heading-content">
      <div>
        <EntityAdminTitle
          editTo={`/manage/leagues/${encodeURIComponent(league.id)}`}
          entity={league.name}
          actions={playbackAction}
        >
          <h1 className="portrait-identity">
            <IdentityMark kind="league" identity={league} />
            {league.name}
            <EcosystemIcon ecosystem={league.ecosystem} />
            <ClassBadge classification={league.classification} />
          </h1>
        </EntityAdminTitle>
        {league.motto && <p className="entity-motto">{league.motto}</p>}
      </div>
      {result.status === 'ready' && result.value && (
        <LeagueSwitcher leagues={result.value} activeId={league.id} panel={panel} />
      )}
    </div>
  );
  const heading = (
    <>
      {breadcrumb ? (
        <BreadcrumbPageHeader
          className="league-context-heading"
          links={breadcrumb.links}
          current={breadcrumb.current}
        >
          {contents}
        </BreadcrumbPageHeader>
      ) : (
        <PageHeader className="league-context-heading">{contents}</PageHeader>
      )}
      <Notify
        message={
          playback.error || (playbackStatus ? managementCopy.leaguePlaybackUpdated : undefined)
        }
        kind={playback.error ? 'error' : 'success'}
      />
    </>
  );
  return heading;
}

function leagueBreadcrumb(
  league: LeagueOverview,
  route: LeagueRoute,
  team: LeagueOverview['divisions'][number]['teams'][number] | undefined,
) {
  if (route.kind === 'player') return undefined;
  const ancestors = [{ href: '/leagues', label: copy.directory }];
  if (route.kind === 'overview') return { links: ancestors, current: league.name };
  const links = [
    ...ancestors,
    {
      href: leaguePath(league.id, seasonSuffix(league.season.number)),
      label: league.name,
    },
  ];
  if (route.kind === 'team')
    links.push({
      href: leaguePath(league.id, `/teams${seasonSuffix(team?.seasonNumber)}`),
      label: copy.teams,
    });
  return {
    links,
    current: route.kind === 'team' ? (team?.name ?? copy.loadingTeam) : copy[route.kind],
  };
}

function leaguePlaybackAction(
  league: LeagueOverview,
  paused: boolean,
  pending: boolean,
  onSelect: () => void,
) {
  const pauseRelevant =
    league.season.schedulePublished &&
    (league.season.interleague || league.season.mode === 'constant') &&
    league.season.progress?.state !== 'complete';
  return pauseRelevant
    ? [
        {
          id: 'league-playback',
          label: paused ? managementCopy.resumeLeague : managementCopy.pauseLeague,
          disabled: pending,
          onSelect,
        },
      ]
    : [];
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
  const [query] = useSearchParams();
  const { result, retry } = useLeagueTeam(teamId, query.get('tab') === 'schedule');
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

  const roster = (
    <div className="league-sections">
      <LeagueRoster detail={detail} />
      {detail.manager && <TeamManagerSection manager={detail.manager} />}
      <ClubStaff coaches={detail.coaches} />
    </div>
  );
  const schedule = (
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
    </div>
  );
  const tabs = [
    { id: 'roster', label: copy.roster, content: roster },
    { id: 'schedule', label: copy.schedule, content: schedule },
    {
      id: 'performance',
      label: teamPerformanceCopy.tab,
      content: (
        <>
          <TeamPerformance teamId={teamId} identity={detail.team} />
          <AwardHistory type="team" id={teamId} />
        </>
      ),
    },
    {
      id: 'office',
      label: copy.office,
      content: (
        <div className="league-sections">
          <OffseasonActivity teamId={teamId} />
          {detail.frontOfficeQuirks && (
            <section className="league-panel">
              <h2>{copy.frontOffice}</h2>
              {detail.frontOfficeQuirks?.length ? (
                <ul className="quirk-badges">
                  {detail.frontOfficeQuirks.map((key) => (
                    <li key={key}>{frontOfficeCopy[key]}</li>
                  ))}
                </ul>
              ) : (
                <p>{copy.neutralOffice}</p>
              )}
            </section>
          )}
        </div>
      ),
    },
    {
      id: 'headlines',
      label: headlinesCopy.teamTab,
      content: <Headlines leagueId={detail.team.leagueId} teamId={teamId} />,
    },
  ];
  return (
    <>
      {header}
      <TeamNavigation tabs={tabs} />
    </>
  );
}

function TeamNavigation({
  tabs,
}: {
  tabs: readonly { id: string; label: string; content: React.ReactNode }[];
}) {
  const [query] = useSearchParams();
  const [selected] = useUrlTab('tab', 'roster', tabs);
  const active = query.get('tab') === 'transactions' ? 'office' : selected;
  return (
    <>
      <PageNavigation
        label={copy.teamTabs}
        links={tabs.map(({ id, label }) => {
          const next = new URLSearchParams(query);
          next.set('tab', id);
          return { id, label, to: `?${next}`, active: id === active };
        })}
      />
      {tabs.find(({ id }) => id === active)?.content}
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
  const shuffle = useManagementWrite();
  const [shuffled, setShuffled] = useState(false);
  const quirks = useTeamQuirksAction(detail?.team.id ?? '', detail?.team.revision ?? 0);
  const actions: EntityAdminAction[] = detail
    ? [
        {
          id: 'manager-shuffle',
          label: managementCopy.managerShuffle,
          disabled: shuffle.pending,
          onSelect: () => {
            void shuffle
              .write(
                `/api/manage/teams/${encodeURIComponent(detail.team.id)}/manager-plan/shuffle`,
                'POST',
                {},
              )
              .then((result) => {
                if (result.ok) setShuffled(true);
              });
          },
        },
      ]
    : [];
  if (detail) actions.push(quirks.action);
  return (
    <PageHeader detail>
      {quirks.notice}
      {detail ? (
        <>
          <div className="team-heading-row">
            <EntityAdminTitle
              editTo={`/manage/teams/${encodeURIComponent(detail.team.id)}`}
              entity={detail.team.name}
              actions={actions}
            >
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
                {detail.team.name} <TeamModifierBadges id={detail.team.id} />
              </Heading>
            </EntityAdminTitle>
            <p className="team-venue">
              <EcosystemIcon ecosystem={detail.ecosystem} />
              {detail.leagueLogo && <IdentityMark kind="league" identity={detail.leagueLogo} />}
              <span>
                {detail.team.cityId ? (
                  <Link to={`/cities/${encodeURIComponent(detail.team.cityId)}`}>
                    {detail.team.location}
                  </Link>
                ) : (
                  detail.team.location
                )}
                {copy.venueSeparator}
                <TeamParkLink id={detail.team.parkId} name={detail.park} />
              </span>
            </p>
          </div>
          <ProfileBio
            label={copy.teamBio}
            affiliation={[]}
            fields={[
              [
                copy.teamTier,
                detail.team.classification && (
                  <ClassBadge classification={detail.team.classification} />
                ),
              ],
              [
                copy.teamLeague,
                detail.leagueName && detail.team.leagueId && (
                  <Link to={leaguePath(detail.team.leagueId)}>{detail.leagueName}</Link>
                ),
              ],
              [copy.teamMotto, detail.team.motto],
              [
                teamPerformanceCopy.record,
                detail.seasonStanding &&
                  copy.recordLabel(detail.seasonStanding.wins, detail.seasonStanding.losses),
              ],
              [
                teamPerformanceCopy.division,
                detail.seasonStanding &&
                  `${copy.place(detail.seasonStanding.place, detail.seasonStanding.tied)} · ${detail.seasonStanding.divisionName}`,
              ],
              ...(detail.cohesion
                ? [[copy.teamCohesion, <TeamCohesion band={detail.cohesion} />] as const]
                : []),
            ]}
          />
          <Notify
            message={
              shuffle.error ||
              (shuffled ? managementCopy.managerShuffled(detail.team.name) : undefined)
            }
            kind={shuffle.error ? 'error' : 'success'}
          />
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

function TeamParkLink({ id, name }: { id?: string | null; name: string }) {
  return id ? <Link to={`/parks/${encodeURIComponent(id)}`}>{name}</Link> : <>{name}</>;
}
