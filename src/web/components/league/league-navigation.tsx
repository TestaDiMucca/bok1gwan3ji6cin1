import { leaguePath } from '#api/league-path';
import { leagueCopy as copy } from '#copy/en/league';
import { playoffCopy } from '#copy/en/playoffs';
import { useLeagueId } from '#hooks/use-league-scope';

const links = [
  ['overview', '', copy.overview], ['teams', '/teams', copy.teams], ['schedule', '/schedule', copy.schedule],
  ['standings', '/standings', copy.standings], ['leaders', '/leaders', copy.leaders], ['playoffs', '/playoffs', playoffCopy.title],
] as const;

export function LeagueNavigation({ active, hasSchedule }: { active: 'overview' | 'teams' | 'schedule' | 'standings' | 'leaders' | 'playoffs'; hasSchedule: boolean }) {
  const leagueId = useLeagueId();
  return (
    <nav className="league-nav" aria-label={copy.leagueNavigation}>
      {links.filter(([id]) => id !== 'schedule' || hasSchedule).map(([id, path, label]) => (
        <a key={id} href={leaguePath(leagueId, path)} aria-current={active === id ? 'page' : undefined}>{label}</a>
      ))}
    </nav>
  );
}
