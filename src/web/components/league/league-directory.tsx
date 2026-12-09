import { IdentityMark } from '#components/portraits/appearance';
import { Link } from 'react-router';
import { leaguePath } from '#api/league-path';
import { NavigationDropdown } from '#components/ui/menu-controls';
import { leagueCopy as copy } from '#copy/en/league';
import type { LeagueDirectoryEntry } from '#models/league/league';
import { LeagueStatus } from './league-labels.tsx';

export function DirectoryLeagues({ leagues }: { leagues: readonly LeagueDirectoryEntry[] }) {
  return (
    <ul className="league-list league-division-grid league-directory-list">
      {leagues.map(({ id, name, clubCount, season, accent, logoId }) => (
        <li className="league-panel league-directory-card" key={id} data-accent={accent}>
          <h2 className="portrait-identity">
            <IdentityMark kind="league" identity={{ logoId, accent }} />
            <Link to={leaguePath(id)}>{name}</Link>
          </h2>
          <p>
            {copy.modes[season.mode]} · {copy.teamCount(clubCount)}
          </p>
          <p>
            {copy.namedSeason(season.number, season.displayName)}
            {season.progress && (
              <>
                {' '}
                · <LeagueStatus state={season.progress.state} />
              </>
            )}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function LeagueSwitcher({
  leagues,
  activeId,
  panel,
}: {
  leagues: readonly LeagueDirectoryEntry[];
  activeId: string;
  panel: string;
}) {
  if (leagues.length < 2) return null;

  return (
    <NavigationDropdown
      label={copy.switchLeague}
      options={leagues.map(({ id, name }) => ({
        id,
        label: name,
        to: leaguePath(id, panel),
        current: id === activeId,
      }))}
    />
  );
}
