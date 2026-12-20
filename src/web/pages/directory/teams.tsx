import { PollingNotice } from '#components/league/polling-notice';
import { readTeamsDirectory } from '#api/league';
import { useParams, useSearchParams } from 'react-router';
import { PageLayout, PageHeader } from '#components/layout/page';
import { ReadError } from '#components/league/read-error';
import { TeamDirectory } from '#components/league/teams/team-directory';
import { leagueCopy as copy } from '#copy/en/league';
import { usePollingRead } from '#hooks/use-polling-read';
import { useLeague } from '#hooks/use-league';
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
  const { result, retry } = usePollingRead(readTeamsDirectory, 30_000);
  const leagueId =
    query.get('league') ??
    (result.status === 'ready'
      ? result.value?.find((league) =>
          league.divisions.some((division) => division.teams.some((team) => team.id === id)),
        )?.id
      : undefined);
  if (leagueId)
    return (
      <LeagueScope.Provider value={leagueId}>
        <ScopedTeamPage id={id} />
      </LeagueScope.Provider>
    );
  return (
    <PageLayout className="league-page">
      {result.status === 'loading' && <LoadingStatus>{copy.loadingTeam}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.teamError} retry={retry} />}
      {result.status === 'ready' && <h1>{copy.teamNotFound}</h1>}
    </PageLayout>
  );
}

function ScopedTeamPage({ id }: { id: string }) {
  const { result, retry } = useLeague();
  return (
    <PageLayout className="league-page">
      <Breadcrumb
        links={[{ href: '/teams', label: copy.teams }]}
        current={
          result.status === 'ready'
            ? (result.value?.divisions
                .flatMap((division) => division.teams)
                .find((team) => team.id === id)?.name ?? copy.loadingTeam)
            : copy.loadingTeam
        }
      />
      {result.status === 'loading' && <LoadingStatus>{copy.loadingTeam}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.teamError} retry={retry} />}
      {result.status === 'ready' && result.value && (
        <TeamContent teamId={id} mode={result.value.season.mode} standalone />
      )}
      {result.status === 'ready' && !result.value && <h1>{copy.teamNotFound}</h1>}
    </PageLayout>
  );
}
