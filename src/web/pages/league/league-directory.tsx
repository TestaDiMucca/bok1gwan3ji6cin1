import { DirectoryLeagues } from '#components/league/league-directory';
import { ReadError } from '#components/league/read-error';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueDirectory } from '#hooks/use-league';
import '#styles/league.css';

export function LeagueDirectoryPage() {
  const { result, retry } = useLeagueDirectory();
  const leagues = result.status === 'ready' ? (result.value ?? []) : [];
  return (
    <main className="league-page" id="main-content" tabIndex={-1}>
      <header className="league-heading">
        <h1>{copy.directory}</h1>
      </header>
      {result.status === 'loading' && <p role="status">{copy.loadingDirectory}</p>}
      {result.status === 'error' && <ReadError message={copy.directoryError} retry={retry} />}
      {result.status === 'ready' &&
        (leagues.length ? <DirectoryLeagues leagues={leagues} /> : <EmptyLeagueDirectory />)}
    </main>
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
