import { PageLayout, PageHeader } from '#components/layout/page';
import { Link, useSearchParams } from 'react-router';
import { useState } from 'react';
import { SelectField } from '#components/ui/controls';
import { bracketSizes } from '#helpers/bracket/seeded-bracket';
import { leaguePath } from '#api/league-path';
import {
  readTournament,
  resetTournament,
  setTournamentSelection,
  setTournamentTeams,
  startTournament,
  type TournamentUpdate,
} from '#api/tournament';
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
import { LoadingStatus } from '#components/ui/loading-status';
import { Notify } from '#components/ui/notify';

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
      {result.status === 'loading' && <LoadingStatus>{copy.loading}</LoadingStatus>}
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
  const [selecting, setSelecting] = useState(false);
  const [selectionFailed, setSelectionFailed] = useState(false);

  async function selectTeam(seed: number, id: string) {
    if (result.status !== 'ready' || !result.value || selecting) return;
    const selected = [...result.value.selected];
    const previous = selected[seed - 1];
    const occupied = selected.indexOf(id);
    if (occupied >= 0) selected[occupied] = previous;
    selected[seed - 1] = id;
    setSelecting(true);
    setSelectionFailed(false);
    try {
      replace(await setTournamentSelection(selected));
    } catch {
      setSelectionFailed(true);
    } finally {
      setSelecting(false);
    }
  }

  return (
    <PageLayout className="league-page">
      <PageHeader>
        <Breadcrumb
          links={[{ href: '/exhibition', label: leagueCopy.exhibition }]}
          current={copy.tournament}
        />
        <h1>{copy.tournament}</h1>
      </PageHeader>
      {result.status === 'loading' && <LoadingStatus>{copy.loadingTournament}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.tournamentError} retry={retry} />}
      {result.status === 'ready' && result.value && (
        <div className="league-sections">
          <TournamentControl
            state={result.value.state}
            teams={result.value.teams}
            disabled={selecting}
            onBusyChange={setSelecting}
            onChange={replace}
          />
          <section aria-labelledby="exhibition-bracket-title">
            <h2 id="exhibition-bracket-title" className="league-section-title">
              {copy.bracket}
            </h2>
            <PlayoffBracket
              bracket={result.value.bracket}
              scope="tournament"
              selection={
                result.value.state === 'waiting' && result.value.selected.length
                  ? {
                      options: result.value.options,
                      disabled: selecting,
                      change: (seed, id) => void selectTeam(seed, id),
                    }
                  : undefined
              }
            />
            <Notify kind="error" message={selectionFailed ? copy.startError : undefined} />
          </section>
        </div>
      )}
    </PageLayout>
  );
}

function TournamentControl({
  state,
  teams,
  disabled,
  onBusyChange,
  onChange,
}: {
  state: TournamentUpdate['state'];
  teams: number;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onChange: (update: TournamentUpdate) => void;
}) {
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function start() {
    setStarting(true);
    onBusyChange(true);
    setFailed(false);
    try {
      onChange(await startTournament());
    } catch {
      setFailed(true);
    } finally {
      setStarting(false);
      onBusyChange(false);
    }
  }

  async function changeTeams(count: number) {
    setStarting(true);
    onBusyChange(true);
    setFailed(false);
    try {
      onChange(await setTournamentTeams(count));
    } catch {
      setFailed(true);
    } finally {
      setStarting(false);
      onBusyChange(false);
    }
  }

  async function reset() {
    setStarting(true);
    onBusyChange(true);
    setFailed(false);
    try {
      onChange(await resetTournament());
    } catch {
      setFailed(true);
    } finally {
      setStarting(false);
      onBusyChange(false);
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
      <div className="tournament-control">
        <p role="status" className="league-status">
          {copy.tournamentComplete}
        </p>
        <button
          type="button"
          className="league-action"
          disabled={starting}
          onClick={() => void reset()}
        >
          {copy.resetTournament}
        </button>
        <Notify kind="error" message={failed ? copy.startError : undefined} />
      </div>
    );
  if (state === 'failed') return <p role="alert">{copy.tournamentStopped}</p>;
  return (
    <div className="tournament-control">
      <SelectField
        label={copy.teamCount}
        value={teams}
        disabled={starting || disabled}
        onChange={(event) => void changeTeams(Number(event.target.value))}
      >
        {bracketSizes.map((count) => (
          <option key={count} value={count}>
            {copy.teamCountOption(count)}
          </option>
        ))}
      </SelectField>
      <button
        type="button"
        className="league-action"
        disabled={starting || disabled}
        onClick={() => void start()}
      >
        {starting ? copy.starting : copy.startTournament}
      </button>
      <Notify kind="error" message={failed ? copy.startError : undefined} />
    </div>
  );
}
