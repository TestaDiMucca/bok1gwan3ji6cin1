import { StatsAffiliations } from './affiliations.tsx';
import { ProvisionalMark } from './provisional.tsx';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Link } from 'react-router';
import { PlayerPreview } from '#components/players/player-preview';
import { formatInnings } from '#helpers/statistics/stat-rates';
import { teamPath } from '#api/league-path';
import { statsCopy as copy } from '#copy/en/statistics';
import {
  hittingStats,
  pitchingStats,
  fieldingStats,
  type StatsResponse,
  type StatsMetric,
  type StatsQuery,
} from '#models/statistics';

const extraPitchingStats = [
  'cg',
  'sho',
  'nh',
  'pg',
  'gf',
  'pPerPa',
  'strikePct',
  'kPer9',
  'bbPer9',
] as const;

export function isExtraStatsSort(discipline: StatsQuery['discipline'], sort: StatsMetric) {
  if (sort === 'war' || sort === 'opsPlus' || sort === 'eraPlus') return true;
  if (discipline === 'hitting') return (hittingStats.slice(-7) as readonly string[]).includes(sort);
  if (discipline === 'pitching') return (extraPitchingStats as readonly string[]).includes(sort);
  return (fieldingStats.slice(7) as readonly string[]).includes(sort);
}

export function StatisticsTable({
  data,
  query,
  update,
  extra,
}: {
  extra: boolean;
  data: StatsResponse;
  query: StatsQuery;
  update: (fields: Record<string, string>) => void;
}) {
  const showTeam = showAffiliations(query);
  const affiliationHeading =
    query.timeframe === 'career'
      ? query.view === 'teams'
        ? copy.league
        : copy.careerAffiliations
      : copy.team;
  const columns: readonly StatsMetric[] =
    query.discipline === 'fielding'
      ? extra
        ? [
            ...fieldingStats.filter((key) =>
              [
                'g',
                'defOuts',
                'oaa',
                'rf',
                'rf9',
                'pb',
                'catcherSb',
                'catcherCs',
                'catcherCsPct',
              ].includes(key),
            ),
            ...(query.view === 'players' && query.phase === 'regular' ? ['war' as const] : []),
          ]
        : fieldingStats.slice(0, 7)
      : extra
        ? query.discipline === 'hitting'
          ? [
              'g',
              'pa',
              'ab',
              'ops',
              ...(query.view === 'players' && query.phase === 'regular'
                ? ['opsPlus' as const, 'war' as const]
                : []),
              'lob',
              'rispAvg',
              'gidp',
              'ph',
              'sh',
              'sf',
              'tb',
            ]
          : [
              'g',
              'outs',
              'era',
              ...(query.view === 'players' && query.phase === 'regular'
                ? ['eraPlus' as const]
                : []),
              'whip',
              ...(query.view === 'players' && query.phase === 'regular' ? ['war' as const] : []),
              'wp',
              'gf',
              'pPerPa',
              'strikePct',
              'kPer9',
              'bbPer9',
              'cg',
              'sho',
              'nh',
              'pg',
            ]
        : query.discipline === 'hitting'
          ? hittingStats.slice(0, -7)
          : pitchingStats.filter((key) => !(extraPitchingStats as readonly string[]).includes(key));
  return (
    <div
      className="table-scroll stats-table-scroll"
      role="region"
      aria-label={copy.scrollingTable}
      tabIndex={0}
    >
      <table
        className="season-stats stats-table"
        aria-label={`${query.view === 'players' ? copy.players : copy.teams} ${copy[query.discipline]}`}
      >
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">{copy.rank}</span>
            </th>
            <th scope="col" className="stats-name-column">
              {query.view === 'players' ? copy.players : copy.teams}
            </th>
            {showTeam && <th scope="col">{affiliationHeading}</th>}
            {columns.map((key) => (
              <th
                scope="col"
                key={key}
                aria-sort={
                  query.sort === key
                    ? query.direction === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : 'none'
                }
                data-sorted={query.sort === key || undefined}
              >
                <button
                  type="button"
                  aria-label={copy.sort(copy.columns[key][1])}
                  onClick={() =>
                    update({
                      sort: key,
                      direction:
                        query.sort === key
                          ? query.direction === 'desc'
                            ? 'asc'
                            : 'desc'
                          : key === 'era' || key === 'whip'
                            ? 'asc'
                            : 'desc',
                    })
                  }
                >
                  <abbr title={copy.columns[key][1]}>{copy.columns[key][0]}</abbr>
                  {query.sort === key &&
                    (query.direction === 'asc' ? (
                      <ArrowUp size={12} aria-hidden="true" />
                    ) : (
                      <ArrowDown size={12} aria-hidden="true" />
                    ))}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={row.id}>
              <td>{row.rank ?? '–'}</td>
              <th scope="row" className="stats-name-column">
                {row.kind === 'player' ? (
                  <span className="stats-player-name">
                    <PlayerPreview
                      player={row.player}
                      showNickname={false}
                      href={`/players/${encodeURIComponent(row.id)}`}
                    />
                    {row.player.positions[0] && (
                      <span className="stats-player-position">{row.player.positions[0]}</span>
                    )}
                  </span>
                ) : (
                  <Link
                    to={teamPath(
                      {
                        id: row.id,
                        seasonNumber:
                          query.timeframe === 'career'
                            ? undefined
                            : row.affiliations[0]?.seasonNumber,
                      },
                      row.affiliations[0]?.leagueId,
                    )}
                  >
                    {row.name}
                  </Link>
                )}
              </th>
              {showTeam && (
                <td className="stats-affiliations">
                  <StatsAffiliations affiliations={row.affiliations} query={query} />
                </td>
              )}
              {columns.map((key) => (
                <td key={key} data-sorted={query.sort === key || undefined}>
                  {formatStat(key, row.values[key] ?? null)}
                  {((key === 'opsPlus' && row.publicProvisional) ||
                    (key === 'eraPlus' && row.eraPlusProvisional)) &&
                    row.values[key] != null && <ProvisionalMark />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function formatStat(key: StatsMetric, value: number | null) {
  if (value === null) return '–';
  if (key === 'opsPlus' || key === 'eraPlus') return String(Math.round(value));
  if (key === 'war') return value.toFixed(1);
  if (key === 'outs' || key === 'defOuts') return formatInnings(value);
  if (key === 'catcherCsPct') return `${(value * 100).toFixed(1)}%`;
  if (key === 'fpct') return value.toFixed(3).replace(/^0\./, '.');
  if (key === 'rf' || key === 'rf9' || key === 'oaa') return value.toFixed(2);
  if (['era', 'whip', 'pPerPa', 'kPer9', 'bbPer9'].includes(key)) return value.toFixed(2);
  if (key === 'strikePct') return `${(value * 100).toFixed(1)}%`;
  if (['avg', 'obp', 'slg', 'ops', 'rispAvg'].includes(key))
    return value.toFixed(3).replace(/^0\./, '.');
  return String(value);
}

function showAffiliations(query: StatsQuery) {
  return query.timeframe === 'career'
    ? query.view === 'players' || !query.league
    : query.view === 'players' && !query.team;
}
