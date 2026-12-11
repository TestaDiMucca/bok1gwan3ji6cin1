import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { readPlayers } from '#api/players';
import { PageLayout, PageHeader } from '#components/layout/page';
import { PlayerCardLink } from '#components/players/player-card';
import { ReadError } from '#components/league/read-error';
import { FilterBar, SelectField } from '#components/ui/controls';
import { usePollingRead } from '#hooks/use-polling-read';
import { leagueCopy } from '#copy/en/league';
import { playerCopy as copy } from '#copy/en/players';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';

const letters = ['all', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#'];
export function PlayersPage() {
  const [query, setQuery] = useSearchParams();
  const letter = letters.includes(query.get('letter') ?? '') ? query.get('letter')! : 'A';
  const page = Math.max(1, Number(query.get('page')) || 1);
  const read = useCallback(
    (signal: AbortSignal) => readPlayers(letter, page, signal),
    [letter, page],
  );
  const { result, retry } = usePollingRead(read, 30000, true);
  return (
    <PageLayout className="league-page">
      <PageHeader>
        <h1>{leagueCopy.players}</h1>
      </PageHeader>
      <FilterBar>
        <SelectField
          label={copy.surnameLetter}
          aria-label={copy.surnameLetter}
          value={letter}
          onChange={(event) => setQuery({ letter: event.target.value })}
        >
          {letters.map((value) => (
            <option key={value} value={value}>
              {value === 'all' ? copy.all : value === '#' ? copy.other : value}
            </option>
          ))}
        </SelectField>
      </FilterBar>
      {result.status === 'loading' && <LoadingStatus>{copy.loading}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.failed} retry={retry} />}
      {result.status === 'ready' && (
        <>
          <ul className="player-card-grid">
            {result.value?.entries.map((player) => (
              <li key={player.id}>
                <PlayerCardLink player={player} />
              </li>
            ))}
          </ul>
          {!result.value?.entries.length && <p>{copy.empty}</p>}
          <nav className="player-pagination" aria-label={leagueCopy.players}>
            {page > 1 && (
              <Link to={`?letter=${encodeURIComponent(letter)}&page=${page - 1}`}>
                {copy.previous}
              </Link>
            )}
            {result.value?.hasNext && (
              <Link to={`?letter=${encodeURIComponent(letter)}&page=${page + 1}`}>{copy.next}</Link>
            )}
          </nav>
        </>
      )}
    </PageLayout>
  );
}
