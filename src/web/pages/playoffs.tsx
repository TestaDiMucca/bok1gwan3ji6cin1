import { PageLayout, PageHeader } from '#components/layout/page';
import { Link, useSearchParams } from 'react-router';
import { useState } from 'react';
import { leaguePath } from '#api/league-path';
import { readTournament, startTournament, type TournamentUpdate } from '#api/tournament';
import { LeagueStatus } from '#components/league/league-labels';
import { PlayoffBracket } from '#components/league/playoff-bracket';
import { ReadError } from '#components/league/read-error';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { leagueCopy } from '#copy/en/league';
import { playoffCopy as copy } from '#copy/en/playoffs';
import { useLeaguePlayoffs } from '#hooks/use-league';
import { useLeagueId } from '#hooks/use-league-scope';
import { usePollingRead } from '#hooks/use-polling-read';
import '#styles/league.css';

export function LeaguePlayoffsContent({ paused = false }: { paused?: boolean }) {
  const leagueId = useLeagueId();
  const { result, retry } = useLeaguePlayoffs();
  const [query] = useSearchParams();
  const season = query.get('season');

  return (
    <>
      <PageHeader detail>
        <h2>{copy.title}</h2>
      </PageHeader>
      {result.status === 'loading' && <p role="status">{copy.loading}</p>}
      {result.status === 'error' && <ReadError message={copy.error} retry={retry} />}
      {result.status === 'ready' &&
        (result.value ? (
          <PlayoffBracket bracket={result.value} scope="league" paused={paused} />
        ) : (
          <section className="league-panel league-empty" aria-label={copy.bracket}>
            <p>{copy.waiting}</p>
            <Link
              to={leaguePath(
                leagueId,
                season ? `/standings?season=${encodeURIComponent(season)}` : '/standings',
              )}
            >
              {copy.viewStandings}
            </Link>
          </section>
        ))}
    </>
  );
}

export function ExhibitionTournamentPage() {
  const { result, retry, replace } = usePollingRead(readTournament, 500);

  return (
    <PageLayout className="league-page">
      <PageHeader>
        <Breadcrumb
          links={[{ href: '/exhibition', label: leagueCopy.exhibition }]}
          current={copy.tournament}
        />
        <h1>{copy.tournament}</h1>
      </PageHeader>
      {result.status === 'loading' && <p role="status">{copy.loadingTournament}</p>}
      {result.status === 'error' && <ReadError message={copy.tournamentError} retry={retry} />}
      {result.status === 'ready' && result.value && (
        <div className="league-sections">
          <TournamentControl state={result.value.state} onStart={replace} />
          <section aria-labelledby="exhibition-bracket-title">
            <h2 id="exhibition-bracket-title" className="league-section-title">
              {copy.bracket}
            </h2>
            <PlayoffBracket bracket={result.value.bracket} scope="tournament" />
          </section>
        </div>
      )}
    </PageLayout>
  );
}

function TournamentControl({
  state,
  onStart,
}: {
  state: TournamentUpdate['state'];
  onStart: (update: TournamentUpdate) => void;
}) {
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function start() {
    setStarting(true);
    setFailed(false);
    try {
      onStart(await startTournament());
    } catch {
      setFailed(true);
    } finally {
      setStarting(false);
    }
  }

  if (state === 'playing')
    return (
      <p role="status">
        <LeagueStatus state="live" />
      </p>
    );
  if (state === 'complete')
    return (
      <p role="status" className="league-status">
        {copy.tournamentComplete}
      </p>
    );
  if (state === 'failed') return <p role="alert">{copy.tournamentStopped}</p>;
  return (
    <div className="tournament-control">
      <button
        type="button"
        className="league-action"
        disabled={starting}
        onClick={() => void start()}
      >
        {starting ? copy.starting : copy.startTournament}
      </button>
      {failed && <p role="alert">{copy.startError}</p>}
    </div>
  );
}
