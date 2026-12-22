import { resolveStatsScope } from '#helpers/statistics/stats-scope';
import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { readStatistics } from '#api/statistics';
import { usePollingRead } from './use-polling-read.ts';
import { statsPositions, type StatsQuery } from '#models/statistics';

export function useStatistics() {
  const [params, setParams] = useSearchParams();
  const request = new URLSearchParams(params);
  if (request.get('view') === 'records') request.set('view', 'players');
  const search = request.toString();
  const read = useCallback((signal: AbortSignal) => readStatistics(search, signal), [search]);
  const state = usePollingRead(read, 30000);
  const data = state.result.status === 'ready' ? state.result.value : undefined;
  const requested = controlsQuery(params);
  const query = data ? resolveStatsScope(requested, data.metadata) : requested;
  function update(changes: Record<string, string>, resetPage = true) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (query.league) next.set('league', query.league);
      next.set('season', String(query.season));
      for (const [key, value] of Object.entries(changes)) {
        if (value === '') next.delete(key);
        else next.set(key, value);
      }
      if (
        changes.phase === 'postseason' &&
        ['opsPlus', 'eraPlus', 'war'].includes(next.get('sort') ?? '')
      ) {
        next.set(
          'sort',
          query.discipline === 'hitting' ? 'hr' : query.discipline === 'pitching' ? 'so' : 'fpct',
        );
        next.set('direction', 'desc');
      }
      if (resetPage) next.delete('page');
      return next;
    });
  }
  return {
    ...state,
    data,
    query,
    update,
    reset: () =>
      setParams({
        timeframe: query.timeframe,
        view: query.view,
        discipline: query.discipline,
        ...(query.league ? { league: query.league } : {}),
      }),
  };
}
function controlsQuery(params: URLSearchParams): StatsQuery {
  const requestedDiscipline = params.get('discipline');
  const discipline =
    requestedDiscipline === 'pitching' || requestedDiscipline === 'fielding'
      ? requestedDiscipline
      : 'hitting';
  return {
    view: params.get('view') === 'teams' ? 'teams' : 'players',
    discipline,
    timeframe: params.get('timeframe') === 'career' ? 'career' : 'season',
    season:
      params.get('season') && params.get('season') !== 'latest'
        ? Number(params.get('season'))
        : 'latest',
    phase: params.get('phase') === 'postseason' ? 'postseason' : 'regular',
    league: params.get('league') || undefined,
    team: params.get('team') || undefined,
    positions: (params.get('positions') ?? '')
      .split(',')
      .filter((p) => (statsPositions as readonly string[]).includes(p)),
    qualified: params.get('pool') === 'qualified',
    hideNoStats: params.get('hideNoStats') === 'true',
    sort: (params.get('sort') ??
      (discipline === 'hitting'
        ? 'hr'
        : discipline === 'pitching'
          ? 'so'
          : 'fpct')) as StatsQuery['sort'],
    direction: params.get('direction') === 'asc' ? 'asc' : 'desc',
    page: Number(params.get('page') ?? 1),
    limit: Number(params.get('limit') ?? 25) as StatsQuery['limit'],
  };
}
