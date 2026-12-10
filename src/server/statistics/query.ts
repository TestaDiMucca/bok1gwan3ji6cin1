import { hittingStats, pitchingStats, statsPositions, type StatsQuery } from '#models/statistics';
import { invalid } from '#server/management/errors';

export function parseStatsQuery(input: Record<string, unknown>): StatsQuery {
  const view = choice(input.view, ['players', 'teams'] as const, 'players');
  const discipline = choice(input.discipline, ['hitting', 'pitching'] as const, 'hitting');
  const columns = discipline === 'hitting' ? hittingStats : pitchingStats;
  const positions = String(input.positions ?? '')
    .split(',')
    .filter(Boolean);
  if (positions.some((position) => !(statsPositions as readonly string[]).includes(position)))
    invalid('Choose valid positions.');
  const season =
    input.season === undefined || input.season === 'latest'
      ? 'latest'
      : whole(input.season, 1, 1000000);
  const limit = whole(input.limit ?? 25, 1, 100);
  if (![25, 50, 100].includes(limit)) invalid('Choose 25, 50, or 100 rows.');
  return {
    view,
    discipline,
    timeframe: choice(input.timeframe, ['season', 'career'] as const, 'season'),
    season,
    phase: choice(input.phase, ['regular', 'postseason'] as const, 'regular'),
    league: identifier(input.league),
    team: identifier(input.team),
    positions: [...new Set(positions)].sort(),
    qualified: choice(input.pool, ['all', 'qualified'] as const, 'all') === 'qualified',
    hideNoStats: choice(input.hideNoStats, ['true', 'false'] as const, 'false') === 'true',
    sort: choice(input.sort, columns, discipline === 'hitting' ? 'hr' : 'so'),
    direction: choice(input.direction, ['asc', 'desc'] as const, 'desc'),
    page: whole(input.page ?? 1, 1, 1000000),
    limit: limit as StatsQuery['limit'],
  };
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
