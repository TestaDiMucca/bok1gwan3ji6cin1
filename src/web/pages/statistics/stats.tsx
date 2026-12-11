import { useState } from 'react';
import { PageLayout, PageHeader } from '#components/layout/page';
import { TabBlock } from '#components/layout/tab-block';
import { SelectField } from '#components/ui/controls';
import { StatsFilters } from '#components/statistics/filters';
import { StatisticsTable } from '#components/statistics/table';
import { useStatistics } from '#hooks/use-statistics';
import { statsCopy as copy } from '#copy/en/statistics';
import '#styles/statistics.css';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';

export function StatsPage() {
  const [extra, setExtra] = useState(false);
  const stats = useStatistics();
  const { data, query, update } = stats;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / query.limit));
  const content = (
    <>
      {stats.result.status === 'error' ? (
        <p role="alert">
          {copy.error} <button onClick={stats.retry}>{copy.retry}</button>
        </p>
      ) : !stats.current || !data ? (
        <LoadingStatus>{copy.loading}</LoadingStatus>
      ) : data.status === 'preparing' ? (
        <p role="status">{copy.preparing}</p>
      ) : (
        <>
          {data.rows.length ? (
            <StatisticsTable data={data} query={query} update={update} extra={extra} />
          ) : (
            <p role="status">{copy.empty}</p>
          )}
          <nav className="stats-pagination" aria-label={copy.pagination}>
            <div className="stats-pagination-controls">
              <button
                className="ui-control"
                type="button"
                disabled={query.page <= 1}
                onClick={() => update({ page: String(query.page - 1) }, false)}
              >
                {copy.previous}
              </button>
              <span aria-live="polite">{copy.page(query.page, pages, data.total)}</span>
              <button
                className="ui-control"
                type="button"
                disabled={query.page >= pages}
                onClick={() => update({ page: String(query.page + 1) }, false)}
              >
                {copy.next}
              </button>
            </div>
            <div className="stats-page-size">
              <SelectField
                label={copy.pageSize}
                value={query.limit}
                onChange={(e) => update({ limit: e.target.value })}
              >
                {[25, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </SelectField>
            </div>
          </nav>
        </>
      )}
    </>
  );
  const discipline = (
    <TabBlock
      variant="subtle"
      label={copy.discipline}
      selected={query.discipline}
      onSelect={(discipline) =>
        update({ discipline, sort: discipline === 'hitting' ? 'hr' : 'so', direction: 'desc' })
      }
      tabs={[
        { id: 'hitting', label: copy.hitting, content },
        { id: 'pitching', label: copy.pitching, content },
      ]}
    />
  );
  const filtered = (
    <>
      <StatsFilters
        query={query}
        metadata={data?.metadata}
        update={update}
        reset={stats.reset}
        extra={extra}
        setExtra={setExtra}
      />
      {discipline}
    </>
  );
  return (
    <PageLayout className="league-page stats-page">
      <PageHeader>
        <h1>{copy.title}</h1>
      </PageHeader>
      <TabBlock
        variant="underline"
        label={copy.view}
        selected={query.view}
        onSelect={(view) => update({ view })}
        tabs={[
          { id: 'players', label: copy.players, content: filtered },
          { id: 'teams', label: copy.teams, content: filtered },
        ]}
      />
    </PageLayout>
  );
}
