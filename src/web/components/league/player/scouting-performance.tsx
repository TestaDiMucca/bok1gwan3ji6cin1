import type { ScoutingReport } from '#models/scouting';
import { scoutingCopy as copy } from '#copy/en/scouting';

function relativeTime(timestamp: number, now = Date.now()) {
  const seconds = (timestamp - now) / 1000;
  const absoluteSeconds = Math.abs(seconds);
  const units = [
    { limit: 60, seconds: 1, unit: 'second' },
    { limit: 60 * 60, seconds: 60, unit: 'minute' },
    { limit: 24 * 60 * 60, seconds: 60 * 60, unit: 'hour' },
    { limit: 30 * 24 * 60 * 60, seconds: 24 * 60 * 60, unit: 'day' },
    { limit: 365 * 24 * 60 * 60, seconds: 30 * 24 * 60 * 60, unit: 'month' },
    { limit: Infinity, seconds: 365 * 24 * 60 * 60, unit: 'year' },
  ] as const;
  const { seconds: unitSeconds, unit } =
    units.find(({ limit }) => absoluteSeconds < limit) ?? units[units.length - 1];
  return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(
    Math.round(seconds / unitSeconds),
    unit,
  );
}

export function ScoutingPerformance({
  report,
  hasLeague = true,
}: {
  report?: ScoutingReport;
  hasLeague?: boolean;
}) {
  return (
    <section className="scouting-performance" aria-label={copy.heading}>
      {!hasLeague ? (
        <p>{copy.notScouted}</p>
      ) : !report ? (
        <p>{copy.pending}</p>
      ) : (
        <>
          <table>
            <colgroup>
              <col className="scouting-contribution-column" />
              <col className="scouting-percentile-column" />
              <col />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">{copy.category}</th>
                <th scope="col">{copy.percentile}</th>
                <th scope="col">{copy.grade}</th>
              </tr>
            </thead>
            <tbody>
              {(['total', 'batting', 'fielding', 'pitching'] as const).map((key) => {
                const result = report[key];
                return (
                  <tr key={key}>
                    <th scope="row">{copy.categories[key]}</th>
                    {result.status === 'ready' ? (
                      <>
                        <td>{copy.percentileValue(result.percentile!)}</td>
                        <td>{result.grade}</td>
                      </>
                    ) : (
                      <td colSpan={2}>
                        {result.status === 'unavailable' ? copy.unavailable : copy.insufficient}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="scouting-context">
            <time dateTime={new Date(report.updatedAt).toISOString()}>
              {copy.updated(relativeTime(report.updatedAt))}
            </time>
          </p>
        </>
      )}
    </section>
  );
}
