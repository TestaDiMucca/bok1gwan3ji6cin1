import {
  fieldingStats,
  hittingStats,
  pitchingStats,
  statsPositions,
  type StatsQuery,
} from '#models/statistics';
import { invalid } from '#server/application/management/errors';
import { isLeagueEcosystem } from '#models/league/ecosystem';

export function parseStatsQuery(input: Record<string, unknown>): StatsQuery {
  const view = choice(input.view, ['players', 'teams'] as const, 'players');
  const discipline = choice(
    input.discipline,
    ['hitting', 'pitching', 'fielding'] as const,
    'hitting',
  );
  const columns = sortColumns(view, discipline, input.phase);
  const positions = String(input.positions ?? '')
    .split(',')
    .filter(Boolean);
  if (positions.some((position) => !(statsPositions as readonly string[]).includes(position)))
    invalid('Choose valid positions.');
  if (
    discipline === 'fielding' &&
    (positions.length > 1 || positions.some((p) => ['OF', 'DH', 'PH', 'PR'].includes(p)))
  )
    invalid('Choose one defensive position or all positions.');
  const season =
    input.season === undefined || input.season === 'latest'
      ? 'latest'
      : whole(input.season, 1, 1000000);
  const limit = whole(input.limit ?? 25, 1, 100);
  const ecosystem = input.ecosystem || undefined;
  if (ecosystem !== undefined && !isLeagueEcosystem(ecosystem))
    invalid('Choose a valid ecosystem.');
  if (![25, 50, 100].includes(limit)) invalid('Choose 25, 50, or 100 rows.');
  return {
    ecosystem,
    view,
    discipline,
    timeframe: choice(input.timeframe, ['season', 'career'] as const, 'season'),
    season,
    phase: choice(input.phase, ['regular', 'postseason'] as const, 'regular'),
    league: identifier(input.league),
    team: identifier(input.team),
    positions: [...new Set(positions)].sort(),
    qualified:
      discipline !== 'fielding' &&
      choice(input.pool, ['all', 'qualified'] as const, 'all') === 'qualified',
    hideNoStats:
      discipline !== 'fielding' &&
      choice(input.hideNoStats, ['true', 'false'] as const, 'false') === 'true',
    sort: choice(
      input.sort,
      columns,
      discipline === 'hitting' ? 'hr' : discipline === 'pitching' ? 'so' : 'fpct',
    ),
    direction: choice(input.direction, ['asc', 'desc'] as const, 'desc'),
    page: whole(input.page ?? 1, 1, 1000000),
    limit: limit as StatsQuery['limit'],
  };
}
function sortColumns(
  view: StatsQuery['view'],
  discipline: StatsQuery['discipline'],
  phase: unknown,
) {
  const publicMetrics =
    view === 'players' && (phase === undefined || phase === 'regular')
      ? discipline === 'hitting'
        ? (['opsPlus', 'war'] as const)
        : discipline === 'pitching'
          ? (['eraPlus', 'war'] as const)
          : (['war'] as const)
      : [];
  const columns = [
    ...(discipline === 'hitting'
      ? hittingStats
      : discipline === 'pitching'
        ? pitchingStats
        : fieldingStats),
    ...publicMetrics,
  ];
  return columns;
}
function choice<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !options.includes(value as T))
    invalid('Choose a valid stats filter.');
  return value as T;
}
function identifier(value: unknown) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 160) invalid('Choose a valid league or team.');
  return value;
}
function whole(value: unknown, min: number, max: number) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max)
    invalid('Choose a valid stats page, season, or page size.');
  return number;
}
