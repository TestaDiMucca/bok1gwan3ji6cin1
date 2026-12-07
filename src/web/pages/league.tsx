import { useEffect } from 'react';
import { leaguePath } from '#api/league-path';
import { LeagueSwitcher } from '#components/league/league-directory';
import { LeagueNavigation } from '#components/league/league-navigation';
import { TeamRecord } from '#components/league/league-labels';
import { LeagueHome } from '#components/league/league-overview';
import { LeagueRoster } from '#components/league/league-roster';
import { TeamGames } from '#components/league/league-schedule';
import { LeagueTeams } from '#components/league/league-teams';
import { ReadError } from '#components/league/read-error';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeague, useLeagueDirectory, useLeagueTeam } from '#hooks/use-league';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueOverview } from '#models/league';
import { LeadersContent, PlayerContent, StandingsContent } from './league-stats.tsx';
import { LeagueScheduleView, type ScheduleRoute } from './league-schedule.tsx';
import { EmptyLeagueDirectory } from './league-directory.tsx';
import { LeaguePlayoffsContent } from './playoffs.tsx';
import '#styles/league.css';

export type LeagueRoute = { kind: 'overview' } | { kind: 'teams' } | { kind: 'team'; teamId: string } | ScheduleRoute
  | { kind: 'standings' } | { kind: 'leaders' } | { kind: 'playoffs' } | { kind: 'player'; playerId: string };

export function LeaguePage({ route }: { route: LeagueRoute }) {
  const leagueId = useLeagueId();
  const { result, retry } = useLeague();

  if (result.status !== 'ready') {
    return (
      <main className="league-page" id="main-content" tabIndex={-1}>
        <header className="league-heading"><h1>{copy.leagueTitle}</h1></header>
        {result.status === 'loading' ? <p role="status">{copy.loading}</p> : <ReadError message={copy.error} retry={retry} />}
      </main>
    );
  }

  const league = result.value;
  if (league === null) {
    return (
      <main className="league-page" id="main-content" tabIndex={-1}>
        <header className="league-heading"><h1>{copy.leagueTitle}</h1></header>
        {leagueId ? <section className="league-panel league-empty"><h2>{copy.leagueNotFound}</h2><a href="/leagues">{copy.directory}</a></section> : <EmptyLeagueDirectory />}
      </main>
    );
  }

  return <LeagueContent league={league} route={route} />;
}

function LeagueContent({ league, route }: { league: LeagueOverview; route: LeagueRoute }) {
  useEffect(() => {
    if (route.kind === 'overview') document.title = copy.pageTitle(league.name);
  }, [league.name, route.kind]);

  return (
    <main className="league-page" id="main-content" data-accent={league.accent} tabIndex={-1}>
      <LeagueHeading league={league} />
      <LeagueNavigation active={route.kind === 'team' || route.kind === 'player' ? 'teams' : route.kind} hasSchedule={league.season.schedulePublished} />
      {league.season.progress?.state === 'paused' && <p role="alert" className="league-status">{copy.runnerPaused}</p>}
      {route.kind === 'overview' && <LeagueHome league={league} />}
      {route.kind === 'teams' && (
        <>
          <header className="league-heading league-detail-heading"><h2>{copy.teams}</h2></header>
          <LeagueTeams divisions={league.divisions} />
        </>
      )}
      {route.kind === 'team' && <TeamContent teamId={route.teamId} />}
      {route.kind === 'schedule' && <LeagueScheduleView route={route} league={league} />}
      {route.kind === 'standings' && <StandingsContent />}
      {route.kind === 'leaders' && <LeadersContent divisions={league.divisions} />}
      {route.kind === 'playoffs' && <LeaguePlayoffsContent />}
      {route.kind === 'player' && <PlayerContent playerId={route.playerId} />}
    </main>
  );
}

function LeagueHeading({ league }: { league: LeagueOverview }) {
  const { result } = useLeagueDirectory();
  return (
    <header className="league-heading league-context-heading">
      <h1>{league.name}</h1>
      {result.status === 'ready' && result.value && <LeagueSwitcher leagues={result.value} activeId={league.id} />}
    </header>
  );
}

function TeamContent({ teamId }: { teamId: string }) {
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
        <Breadcrumb links={[{ href: leaguePath(leagueId, '/teams'), label: copy.teams }]} current={detail.team.name} />
        <h2>{detail.team.name}</h2>
        <p>{copy.venue(detail.team.location, detail.park)} <TeamRecord record={detail.team.record} /></p>
      </header>
      <div className="league-sections">
        {detail.nextGames.length > 0 && <TeamGames teamId={detail.team.id} games={detail.nextGames} />}
        {detail.recentResults.length > 0 && <TeamGames teamId={detail.team.id} games={detail.recentResults} final />}
        {(detail.nextGames.length > 0 || detail.recentResults.length > 0) &&
          <a href={leaguePath(leagueId, `/schedule?team=${encodeURIComponent(detail.team.id)}`)}>{copy.fullTeamSchedule}</a>}
        <LeagueRoster detail={detail} />
      </div>
    </>
  );
}
