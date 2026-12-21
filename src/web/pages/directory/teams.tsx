import { PollingNotice } from '#components/league/polling-notice';
import { readTeamContext, readTeamsDirectory } from '#api/league';
import { useCallback } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { PageLayout, PageHeader } from '#components/layout/page';
import { ReadError } from '#components/league/read-error';
import { TeamDirectory } from '#components/league/teams/team-directory';
import { leagueCopy as copy } from '#copy/en/league';
import { usePollingRead } from '#hooks/use-polling-read';
import { LeagueScope } from '#hooks/use-league-scope';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { TeamContent } from '#pages/league/league';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';

export function TeamsPage() {
  const { result, retry, stale, lastUpdated } = usePollingRead(readTeamsDirectory, 30_000);
  return (
    <PageLayout className="league-page">
      <PollingNotice stale={stale} lastUpdated={lastUpdated} retry={retry} />
      <PageHeader>
        <h1>{copy.teams}</h1>
      </PageHeader>
      {result.status === 'loading' && <LoadingStatus>{copy.teamsLoading}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.teamsError} retry={retry} />}
      {result.status === 'ready' &&
        (result.value?.length ? (
          <TeamDirectory leagues={result.value} />
        ) : (
          <p>{copy.teamsEmpty}</p>
        ))}
    </PageLayout>
  );
}

export function TeamPage() {
  const { id = '' } = useParams();
  const [query] = useSearchParams();
  const contextQuery = new URLSearchParams();
  for (const key of ['league', 'season']) {
    const value = query.get(key);
    if (value) contextQuery.set(key, value);
  }
  const key = contextQuery.toString();
  const read = useCallback((signal: AbortSignal) => readTeamContext(id, key, signal), [id, key]);
  const { result, retry } = usePollingRead(read, null, true);
  const context = result.status === 'ready' ? result.value : null;
  return (
    <PageLayout className="league-page">
      <Breadcrumb
        links={[{ href: '/teams', label: copy.teams }]}
        current={context?.name ?? copy.loadingTeam}
      />
      {result.status === 'loading' && <LoadingStatus>{copy.loadingTeam}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.teamError} retry={retry} />}
      {context && (
        <LeagueScope.Provider value={context.leagueId}>
          <TeamContent teamId={id} mode={context.mode} standalone />
        </LeagueScope.Provider>
      )}
      {result.status === 'ready' && !context && <h1>{copy.teamNotFound}</h1>}
    </PageLayout>
  );
}
