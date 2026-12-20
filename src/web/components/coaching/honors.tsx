import { useCallback } from 'react';
import { Link } from 'react-router';
import { readCoaching } from '#api/coaching';
import { usePollingRead } from '#hooks/use-polling-read';
import type { WorldHonors } from '#models/league/world-honors';
import { coachCopy as copy } from '#copy/en/coaches';
import { ReadError } from '#components/league/read-error';
import { LoadingStatus } from '#components/ui/loading-status';

export function HonorsSection({ playerId }: { playerId?: string }) {
  const read = useCallback(
    (signal: AbortSignal) =>
      readCoaching<WorldHonors>(
        'honors' + (playerId ? '/players/' + encodeURIComponent(playerId) : ''),
        signal,
      ),
    [playerId],
  );
  const { result, retry } = usePollingRead(read, 60000, true);
  if (result.status === 'loading') return <LoadingStatus>Loading honors…</LoadingStatus>;
  if (result.status === 'error')
    return <ReadError message="Honors could not be loaded." retry={retry} />;
  if (!result.value || (!result.value.honors.length && !result.value.hall.length)) return null;
  const { honors, hall } = result.value;
  const date = (at: number) => (
    <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleDateString()}</time>
  );
  const player = (id: string, name: string) => (
    <Link to={'/player/' + encodeURIComponent(id)}>{name}</Link>
  );
  return (
    <>
      {Boolean(honors.length) && (
        <section className="league-panel">
          <h2>{copy.honors}</h2>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{copy.honors}</th>
                  <th>Player</th>
                  <th>Scope</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {honors.map((h) => (
                  <tr key={h.cutoff + '/' + h.category + '/' + h.playerId}>
                    <td>
                      {h.category === 'mvp'
                        ? copy.mvp
                        : h.category[0].toUpperCase() + h.category.slice(1)}
                    </td>
                    <td>{player(h.playerId, h.name)}</td>
                    <td>
                      {h.scopes
                        .map((s) => (s === 'overall' ? copy.overall : copy.ecosystem))
                        .join(' · ')}
                    </td>
                    <td>{date(h.cutoff)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {Boolean(hall.length) && (
        <section className="league-panel">
          <h2>{copy.hall}</h2>
          <ul className="management-list">
            {hall.map((h) => (
              <li key={h.playerId}>
                {player(h.playerId, h.name)} · {date(h.cutoff)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
