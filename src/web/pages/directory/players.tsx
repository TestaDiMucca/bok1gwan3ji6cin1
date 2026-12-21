import { PollingNotice } from '#components/league/polling-notice';
import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { readPlayers } from '#api/players';
import { PageLayout, PageHeader } from '#components/layout/page';
import { PlayerCardLink } from '#components/players/player-card';
import { PlayerDirectoryFilters } from '#components/players/player-directory-filters';
import { ReadError } from '#components/league/read-error';
import { usePollingRead } from '#hooks/use-polling-read';
import { leagueCopy } from '#copy/en/league';
import { playerCopy as copy } from '#copy/en/players';
import {
  playerDirectoryPositions,
  playerGenders,
  type PlayerDirectoryFilters as Filters,
} from '#models/player-directory';
import { leagueClasses } from '#models/league/classification';
import { LoadingStatus } from '#components/ui/loading-status';
import { Pagination } from '#components/ui/pagination';
import { paginationCopy } from '#copy/en/pagination';
import '#styles/league.css';
import { PlayerDisciplineProvider } from '#components/league/discipline-badge';

export function PlayersPage() {
  const [query, setQuery] = useSearchParams();
  const filters = directoryFilters(query);
  const requestedPage = Number(query.get('page'));
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 100000
      ? requestedPage
      : 1;
  const unsignedOnly = query.get('unsigned') === '1';
  const { gender, position, tier, league, team } = filters;
  const read = useCallback(
    (signal: AbortSignal) =>
      readPlayers({ gender, position, tier, league, team }, page, signal, unsignedOnly),
    [gender, position, tier, league, team, page, unsignedOnly],
  );
  const { result, retry, stale, lastUpdated } = usePollingRead(read, 30000, true);
  function update(fields: Record<string, string | undefined>) {
    const next = new URLSearchParams(query);
    next.delete('letter');
    next.delete('page');
    for (const [key, value] of Object.entries(fields)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setQuery(next);
  }
  return (
    <PageLayout className="league-page">
      <PollingNotice stale={stale} lastUpdated={lastUpdated} retry={retry} />
      <PageHeader>
        <h1>{leagueCopy.players}</h1>
      </PageHeader>
      <PlayerDirectoryFilters filters={filters} unsignedOnly={unsignedOnly} update={update} />
      {result.status === 'loading' && <LoadingStatus>{copy.loading}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.failed} retry={retry} />}
      {result.status === 'ready' && (
        <>
          <PlayerDisciplineProvider ids={result.value?.entries.map(({ id }) => id) ?? []}>
            <ul className="player-card-grid">
              {result.value?.entries.map((player) => (
                <li key={player.id}>
                  <PlayerCardLink player={player} />
                </li>
              ))}
            </ul>
          </PlayerDisciplineProvider>
          {!result.value?.entries.length && <p>{copy.empty}</p>}
          <Pagination
            label={leagueCopy.players}
            status={paginationCopy.page(page)}
            previous={page > 1 ? () => setQuery(playersQuery(query, page - 1)) : undefined}
            next={result.value?.hasNext ? () => setQuery(playersQuery(query, page + 1)) : undefined}
          />
        </>
      )}
    </PageLayout>
  );
}

function directoryFilters(query: URLSearchParams): Filters {
  return {
    gender: playerGenders.find((value) => value === query.get('gender')),
    position: playerDirectoryPositions.find((value) => value === query.get('position')),
    tier: leagueClasses.find((value) => value === query.get('tier')),
    league: query.get('league') || undefined,
    team: query.get('team') || undefined,
  };
}

function playersQuery(query: URLSearchParams, page: number) {
  const next = new URLSearchParams(query);
  next.delete('letter');
  if (page === 1) next.delete('page');
  else next.set('page', String(page));
  return next;
}
