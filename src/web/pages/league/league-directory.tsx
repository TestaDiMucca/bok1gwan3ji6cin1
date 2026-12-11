import { PageLayout, PageHeader } from '#components/layout/page';
import { DirectoryLeagues } from '#components/league/league-directory';
import { ReadError } from '#components/league/read-error';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueDirectory } from '#hooks/use-league';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';

export function LeagueDirectoryPage() {
  const { result, retry } = useLeagueDirectory();
  const leagues = result.status === 'ready' ? (result.value ?? []) : [];
  return (
    <PageLayout className="league-page">
      <PageHeader>
        <h1>{copy.directory}</h1>
      </PageHeader>
      {result.status === 'loading' && <LoadingStatus>{copy.loadingDirectory}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.directoryError} retry={retry} />}
      {result.status === 'ready' && <DirectoryLeagues leagues={leagues} />}
    </PageLayout>
  );
}

export function EmptyLeagueDirectory() {
  return (
    <section className="league-panel league-empty" aria-labelledby="league-empty-title">
      <h2 id="league-empty-title">{copy.uninitialized}</h2>
      <p>
        {copy.uninitializedHelp} <code>{copy.setupCommand}</code>.
      </p>
    </section>
  );
}
