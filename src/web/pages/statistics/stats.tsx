import { CohortChart } from '#components/statistics/cohort-chart';
import { useDisplayPreference } from '#hooks/use-display-preference';
import { PageLayout, PageHeader } from '#components/layout/page';
import { TabBlock } from '#components/layout/tab-block';
import { SelectField } from '#components/ui/controls';
import { StatsFilters } from '#components/statistics/filters';
import { isExtraStatsSort, StatisticsTable } from '#components/statistics/table';
import { useStatistics } from '#hooks/use-statistics';
import { statsCopy as copy } from '#copy/en/statistics';
import '#styles/statistics.css';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';
import { Pagination } from '#components/ui/pagination';
import { useSearchParams } from 'react-router';
import { Records } from '#components/statistics/records';

export function StatsPage() {
  const [params] = useSearchParams();
  const records = params.get('view') === 'records';
  const stats = useStatistics();
  const { data, query, update } = stats;
  const [extraMode, setExtraMode] = useDisplayPreference(
    'stats-extra',
    ['off', 'on'] as const,
    isExtraStatsSort(query.discipline, query.sort) ? 'on' : 'off',
  );
  const extra = extraMode === 'on' || isExtraStatsSort(query.discipline, query.sort);
  const setExtra = (enabled: boolean) => setExtraMode(enabled ? 'on' : 'off');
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
          <Pagination
            label={copy.pagination}
            status={copy.page(query.page, pages, data.total)}
            previous={
              query.page > 1 ? () => update({ page: String(query.page - 1) }, false) : undefined
            }
            next={
              query.page < pages ? () => update({ page: String(query.page + 1) }, false) : undefined
            }
            trailing={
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
            }
          />
        </>
      )}
    </>
  );
  const discipline = (
    <TabBlock
      urlKey="discipline"
      variant="subtle"
      label={copy.discipline}
      selected={query.discipline}
      updateQuery={(next, discipline) => {
        next.set(
          'sort',
          discipline === 'hitting' ? 'hr' : discipline === 'pitching' ? 'so' : 'fpct',
        );
        if (discipline === 'fielding' || query.discipline === 'fielding') {
          next.delete('pool');
          next.delete('positions');
          next.delete('hideNoStats');
        }
        next.set('direction', 'desc');
        next.delete('page');
      }}
      tabs={[
        { id: 'hitting', label: copy.hitting, content },
        { id: 'pitching', label: copy.pitching, content },
        { id: 'fielding', label: copy.fielding, content },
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
        setExtra={(enabled) => {
          setExtra(enabled);
          if (!enabled && isExtraStatsSort(query.discipline, query.sort))
            update({
              sort:
                query.discipline === 'hitting'
                  ? 'hr'
                  : query.discipline === 'pitching'
                    ? 'so'
                    : 'fpct',
              direction: 'desc',
            });
        }}
      />
      {discipline}
      <CohortChart query={query} />
    </>
  );
  return (
    <PageLayout className="league-page stats-page">
      <PageHeader>
        <h1>{copy.title}</h1>
      </PageHeader>
      <TabBlock
        urlKey="view"
        variant="underline"
        label={copy.view}
        selected={records ? 'records' : query.view}
        updateQuery={(next, view) => {
          if (view === 'teams' && ['opsPlus', 'eraPlus', 'war'].includes(next.get('sort') ?? '')) {
            next.set(
              'sort',
              query.discipline === 'hitting'
                ? 'hr'
                : query.discipline === 'pitching'
                  ? 'so'
                  : 'fpct',
            );
            next.set('direction', 'desc');
          }
          next.delete('page');
        }}
        tabs={[
          { id: 'players', label: copy.players, content: filtered },
          { id: 'teams', label: copy.teams, content: filtered },
          {
            id: 'records',
            label: copy.records,
            content: <Records />,
          },
        ]}
      />
    </PageLayout>
  );
}
