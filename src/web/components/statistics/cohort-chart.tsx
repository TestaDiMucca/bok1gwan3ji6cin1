import { useCallback, useState } from 'react';
import { readStatsCohort } from '#api/statistics';
import { usePollingRead } from '#hooks/use-polling-read';
import { SelectField } from '#components/ui/controls';
import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import { visualCopy as copy } from '#copy/en/visual-stats';
import type { StatsQuery } from '#models/statistics';
import '#styles/stat-charts.css';

export function CohortChart({ query }: { query: StatsQuery }) {
  const [open, setOpen] = useState(false);
  if (
    query.view !== 'players' ||
    query.timeframe !== 'season' ||
    query.discipline === 'fielding' ||
    !query.league
  )
    return null;
  return (
    <section className="league-panel visual-stat-section">
      <button
        type="button"
        className="ui-control cohort-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {copy.compare} / {copy.distribution}
      </button>
      {open && <CohortContent query={query} />}
    </section>
  );
}
function CohortContent({ query }: { query: StatsQuery }) {
  const search = new URLSearchParams({
    league: query.league!,
    season: String(query.season),
    phase: query.phase,
    discipline: query.discipline,
    positions: query.positions.join(','),
    ...(query.ecosystem ? { ecosystem: query.ecosystem } : {}),
  }).toString();
  const read = useCallback((signal: AbortSignal) => readStatsCohort(search, signal), [search]);
  const { result, retry } = usePollingRead(read, 30000, true);
  const [firstId, setFirst] = useState('');
  const [secondId, setSecond] = useState('');
  if (result.status === 'loading') return <LoadingStatus>{copy.loading}</LoadingStatus>;
  if (result.status === 'error') return <ReadError message={copy.error} retry={retry} />;
  if (!result.value?.ready) return <p role="status">{copy.loading}</p>;
  const players = result.value.players;
  if (!players.length) return <p role="status">{copy.noValues}</p>;
  const first = players.find((p) => p.id === firstId) ?? players[0];
  const second =
    players.find((p) => p.id === secondId && p.id !== first.id) ??
    players.find((p) => p.id !== first.id);
  const low = Math.min(...players.map((p) => p.value));
  const high = Math.max(...players.map((p) => p.value));
  const bins = Array<number>(12).fill(0);
  for (const p of players)
    bins[Math.min(11, Math.floor((12 * (p.value - low)) / (high - low || 1)))]++;
  const best = Math.max(...bins);
  const binIndex = (value: number) =>
    Math.min(11, Math.floor((12 * (value - low)) / (high - low || 1)));
  const rank = (value: number) =>
    1 +
    players.filter((p) => (query.discipline === 'pitching' ? p.value < value : p.value > value))
      .length;
  const metric = query.discipline === 'pitching' ? 'ERA' : 'OPS';
  return (
    <div className="visual-stat-section">
      <h3>
        {copy.distribution} · {metric}
      </h3>
      <p>{copy.cohort(players.length)}</p>
      <div className="visual-stat-controls">
        {[
          { label: copy.first, player: first, change: setFirst },
          { label: copy.second, player: second, change: setSecond },
        ].map(({ label, player, change }) => (
          <SelectField
            key={label}
            label={label}
            value={player?.id ?? ''}
            onChange={(e) => change(e.target.value)}
            disabled={!player}
          >
            {players
              .filter((p) => label !== copy.second || p.id !== first.id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </SelectField>
        ))}
      </div>
      <figure className="stat-chart">
        <svg viewBox="0 0 320 160" role="img" aria-label={copy.distribution}>
          {bins.map((n, i) => (
            <rect
              key={i}
              className="chart-bar"
              x={20 + i * 24}
              y={128 - (n / best) * 100}
              width="20"
              height={(n / best) * 100}
            />
          ))}
          {[first, second].flatMap((p, i) =>
            p
              ? [
                  <path
                    key={i}
                    className={`chart-indicator chart-indicator-${i}`}
                    d={`M${30 + binIndex(p.value) * 24} 20 V132`}
                  />,
                ]
              : [],
          )}
          <text x="20" y="149">
            {low.toFixed(2)}
          </text>
          <text x="300" y="149" textAnchor="end">
            {high.toFixed(2)}
          </text>
        </svg>
        <figcaption>
          {copy.distribution} · {metric}
        </figcaption>
      </figure>
      <div className="table-scroll" role="region" tabIndex={0} aria-label={copy.compare}>
        <table className="season-stats" aria-label={copy.compare}>
          <thead>
            <tr>
              <th>Player</th>
              <th>{metric}</th>
              <th title={copy.opportunities}>
                {query.discipline === 'pitching' ? copy.outs : copy.plateAppearances}
              </th>
              <th>Rank</th>
            </tr>
          </thead>
          <tbody>
            {[first, second].flatMap((p) =>
              p
                ? [
                    <tr key={p.id}>
                      <th scope="row">{p.name}</th>
                      <td>{p.value.toFixed(3)}</td>
                      <td>{p.opportunities ?? '–'}</td>
                      <td aria-label={copy.position(rank(p.value), players.length)}>
                        {rank(p.value)}/{players.length}
                      </td>
                    </tr>,
                  ]
                : [],
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
