import { useSearchParams } from 'react-router';
import { PageNavigation } from '#components/layout/page-navigation';
import { leaguePath } from '#api/league-path';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueId } from '#hooks/use-league-scope';

const links = [
  ['overview', '', copy.overview],
  ['teams', '/teams', copy.teams],
  ['schedule', '/schedule', copy.schedule],
  ['standings', '/standings', copy.standings],
  ['leaders', '/leaders', copy.leaders],
  ['other', '/other', copy.other],
] as const;

export function LeagueNavigation({
  active,
  hasSchedule,
}: {
  active: 'overview' | 'teams' | 'schedule' | 'standings' | 'leaders' | 'other';
  hasSchedule: boolean;
}) {
  const leagueId = useLeagueId();
  const [query] = useSearchParams();
  const season = query.get('season');
  return (
    <PageNavigation
      label={copy.leagueNavigation}
      links={links
        .filter(([id]) => id !== 'schedule' || hasSchedule)
        .map(([id, path, label]) => ({
          id,
          label,
          to: leaguePath(leagueId, season ? `${path}?season=${encodeURIComponent(season)}` : path),
          active: active === id,
        }))}
    />
  );
}
