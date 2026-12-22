import { useCallback, useState } from 'react';
import { readTeamTimeline } from '#api/league';
import { useLeagueId } from '#hooks/use-league-scope';
import { usePollingRead } from '#hooks/use-polling-read';
import { SelectField, SegmentedFilter } from '#components/ui/controls';
import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import { TrendChart } from '#components/statistics/trend-chart';
import { SeriesChart } from '#components/statistics/series-chart';
import { visualCopy as copy } from '#copy/en/visual-stats';
import type { TeamPerformanceSeason } from '#models/league/team-performance';
import { TeamMark } from '#components/league/team-mark';

export function TeamTimeline({
  team,
  seasons,
}: {
  team: string;
  seasons: readonly TeamPerformanceSeason[];
}) {
  const league = useLeagueId();
  const [number, setNumber] = useState(seasons[0]?.number ?? 1);
  const [phase, setPhase] = useState<'regular' | 'postseason'>('regular');
  const read = useCallback(
    (signal: AbortSignal) => readTeamTimeline(league, team, number, 'regular', signal),
    [league, team, number],
  );
  const readPostseason = useCallback(
    (signal: AbortSignal) => readTeamTimeline(league, team, number, 'postseason', signal),
    [league, team, number],
  );
  const regular = usePollingRead(read, 30000, true);
  const postseason = usePollingRead(readPostseason, 30000, true);
  const { result, retry } = phase === 'regular' ? regular : postseason;
  const hasPostseason =
    postseason.result.status === 'ready' && Boolean(postseason.result.value?.length);
  if (!seasons.length) return null;
  const data = result.status === 'ready' ? (result.value ?? []) : [];
  const opponents = data.map(({ opponent, game }) =>
    opponent
      ? {
          label: `${copy.versus} ${opponent.name}`,
          displayLabel: (
            <span className="chart-opponent">
              {copy.versus} <TeamMark team={opponent} />
              {opponent.name}
            </span>
          ),
        }
      : { label: `G${game}` },
  );
  return (
    <section className="league-panel visual-stat-section team-timeline">
      <h2>{copy.timeline}</h2>
      <div className="visual-stat-controls">
        <SelectField
          label={copy.period}
          value={number}
          onChange={(e) => {
            setNumber(Number(e.target.value));
            setPhase('regular');
          }}
        >
          {seasons.map((s) => (
            <option key={s.number} value={s.number}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SegmentedFilter
          label={copy.scope}
          value={phase}
          change={setPhase}
          options={[
            { value: 'regular', label: copy.regular },
            { value: 'postseason', label: copy.postseason, disabled: !hasPostseason },
          ]}
        />
      </div>
      {result.status === 'loading' ? (
        <LoadingStatus>{copy.loading}</LoadingStatus>
      ) : result.status === 'error' ? (
        <ReadError message={copy.error} retry={retry} />
      ) : (
        <div className="visual-stat-grid">
          <SeriesChart
            label={copy.runComparison}
            period={copy.period}
            observations={opponents}
            series={[
              { name: copy.runs, color: 'var(--primary)', values: data.map((p) => p.scored) },
              {
                name: copy.allowed,
                color: 'var(--league-coast)',
                values: data.map((p) => p.allowed),
              },
            ]}
          />
          <TrendChart
            label={copy.winMargin}
            reference={0}
            bars
            points={data.map((p, i) => ({ ...opponents[i], value: p.margin }))}
          />
        </div>
      )}
    </section>
  );
}
