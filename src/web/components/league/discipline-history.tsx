import { Link } from 'react-router';
import { disciplineCopy as copy } from '#copy/en/discipline';
import type { DisciplineHistory as History } from '#models/discipline-history';
import '#styles/league.css';

export function DisciplineHistory({
  entries,
  management = false,
}: {
  entries?: readonly History[];
  management?: boolean;
}) {
  if (!entries?.length) return null;
  return (
    <section className="league-panel">
      <h2 className="league-section-title">{copy.title}</h2>
      <ul className="discipline-history-list">
        {entries.map((entry) => (
          <li key={entry.gameId + entry.tactic}>
            <Link
              to={`/leagues/${encodeURIComponent(entry.leagueId)}/games/${encodeURIComponent(entry.gameId)}`}
            >
              {copy.tactics[entry.tactic]}
            </Link>
            {' · '}
            {copy.served(entry.served, entry.games)}
            {entry.returnedAt != null && (
              <>
                {' '}
                · {copy.returned} {new Date(entry.returnedAt).toLocaleDateString()}
              </>
            )}
            {management && entry.evidence != null && (
              <details>
                <summary>{copy.evidence}</summary>
                <pre>{JSON.stringify(entry.evidence, null, 2)}</pre>
              </details>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
