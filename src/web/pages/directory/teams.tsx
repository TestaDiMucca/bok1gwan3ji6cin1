import { readTeamsDirectory } from '#api/league';
import { PageLayout, PageHeader } from '#components/layout/page';
import { ReadError } from '#components/league/read-error';
import { TeamDirectory } from '#components/league/teams/team-directory';
import { leagueCopy as copy } from '#copy/en/league';
import { usePollingRead } from '#hooks/use-polling-read';
import '#styles/league.css';

export function TeamsPage() {
  const { result, retry } = usePollingRead(readTeamsDirectory, 30_000);
  return (
    <PageLayout className="league-page">
      <PageHeader>
        <h1>{copy.teams}</h1>
      </PageHeader>
      {result.status === 'loading' && <p role="status">{copy.teamsLoading}</p>}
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
