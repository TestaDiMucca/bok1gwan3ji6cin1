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
  const unsignedOnly = query.get('unsigned') === '1';
  const read = useCallback(
    (signal: AbortSignal) => readPlayers(letter, page, signal, unsignedOnly),
    [letter, page, unsignedOnly],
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
          onChange={(event) =>
            setQuery({
              letter: event.target.value,
              ...(unsignedOnly && { unsigned: '1' }),
            })
          }
        >
          {letters.map((value) => (
            <option key={value} value={value}>
              {value === 'all' ? copy.all : value === '#' ? copy.other : value}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={copy.contractStatus}
          aria-label={copy.contractStatus}
          value={unsignedOnly ? 'unsigned' : 'all'}
          onChange={(event) =>
            setQuery({
              letter,
              ...(event.target.value === 'unsigned' && { unsigned: '1' }),
            })
          }
        >
          <option value="all">{copy.allPlayers}</option>
          <option value="unsigned">{copy.unsigned}</option>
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
              <Link to={playersQuery(letter, page - 1, unsignedOnly)}>{copy.previous}</Link>
            )}
            {result.value?.hasNext && (
              <Link to={playersQuery(letter, page + 1, unsignedOnly)}>{copy.next}</Link>
            )}
          </nav>
        </>
      )}
    </PageLayout>
  );
}

function playersQuery(letter: string, page: number, unsignedOnly: boolean) {
  const query = new URLSearchParams({ letter, page: String(page) });
  if (unsignedOnly) query.set('unsigned', '1');
  return `?${query}`;
}
