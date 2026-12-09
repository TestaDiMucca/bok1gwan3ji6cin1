import { Link, useSearchParams } from 'react-router';
import { leaguePath } from '#api/league-path';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueId } from '#hooks/use-league-scope';

const links = [
  ['overview', '', copy.overview],
  ['teams', '/teams', copy.teams],
  ['schedule', '/schedule', copy.schedule],
  ['standings', '/standings', copy.standings],
  ['leaders', '/leaders', copy.leaders],
] as const;

export function LeagueNavigation({
  active,
  hasSchedule,
}: {
  active: 'overview' | 'teams' | 'schedule' | 'standings' | 'leaders';
  hasSchedule: boolean;
}) {
  const leagueId = useLeagueId();
  const [query] = useSearchParams();
  const season = query.get('season');
  return (
    <nav className="league-nav" aria-label={copy.leagueNavigation}>
      {links
        .filter(([id]) => id !== 'schedule' || hasSchedule)
        .map(([id, path, label]) => (
          <Link
            key={id}
            to={leaguePath(
              leagueId,
              season ? `${path}?season=${encodeURIComponent(season)}` : path,
            )}
            aria-current={active === id ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
    </nav>
  );
}
