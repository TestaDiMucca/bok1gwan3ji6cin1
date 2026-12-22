import { useCallback } from 'react';
import { Link } from 'react-router';
import { leagueApiPath } from '#api/league-path';
import { worldFetch } from '#api/world-scope';
import { usePollingRead } from '#hooks/use-polling-read';
import type { PublicUmpireSeason, UmpireScorecard } from '#models/umpire';
import { umpireCopy as copy } from '#copy/en/umpires';

async function read<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const response = await worldFetch(path, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Scorecards unavailable.');
  return response.json();
}

function rate(correct: number, total: number) {
  return total ? `${((100 * correct) / total).toFixed(1)}%` : '—';
}

export function UmpireScoreValues({ card }: { card: UmpireScorecard }) {
  return (
    <>
      <td>
        {rate(card.correct, card.pitches)} ({card.pitches})
      </td>
      <td>
        {rate(card.edgeCorrect, card.edgePitches)} ({card.edgePitches})
      </td>
      <td>
        {rate(card.consistent, card.comparable)} ({card.comparable})
      </td>
      <td>
        {rate(card.baserunnerCorrect, card.baserunnerCalls)} ({card.baserunnerCalls})
      </td>
    </>
  );
}

export function UmpireScoreHead({ first }: { first: string | readonly string[] }) {
  return (
    <thead>
      <tr>
        {(typeof first === 'string' ? [first] : first).map((label) => (
          <th key={label}>{label}</th>
        ))}
        <th>{copy.pitchAccuracy}</th>
        <th>{copy.edgeAccuracy}</th>
        <th>{copy.consistency}</th>
        <th>{copy.baserunnerAccuracy}</th>
      </tr>
    </thead>
  );
}

export function UmpireSeasonScorecards({ leagueId, season }: { leagueId: string; season: number }) {
  const load = useCallback(
    (signal: AbortSignal) =>
      read<PublicUmpireSeason>(leagueApiPath(leagueId, `/umpires?season=${season}`), signal),
    [leagueId, season],
  );
  const { result } = usePollingRead(load, null, true);
  return (
    <section className="league-panel" aria-labelledby="umpire-season-title">
      <h2 id="umpire-season-title" className="league-section-title">
        {copy.publicScorecards}
      </h2>
      {result.status === 'loading' ? (
        <p>Loading scorecards…</p>
      ) : result.status === 'error' ? (
        <p>Scorecards unavailable.</p>
      ) : !result.value?.crews.length ? (
        <p>No scorecards available for this season.</p>
      ) : (
        <div className="table-scroll">
          <table className="league-roster">
            <UmpireScoreHead first={copy.chief} />
            <tbody>
              {result.value.crews.map(({ id, chief, games, card }) => (
                <tr key={id ?? 'neutral'}>
                  <th scope="row">
                    {id ? <Link to={`/umpires/${encodeURIComponent(id)}`}>{chief}</Link> : chief}
                    {' · '}
                    {games} G
                  </th>
                  <UmpireScoreValues card={card} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
