import { scrubCopy } from '#copy/en/scrub';
import { ScrubEntry } from './scrub-entry.tsx';
import { EcosystemIcon } from './ecosystem-icon.tsx';
import { ClassBadge } from './class-badge.tsx';
import { IdentityMark } from '#components/portraits/appearance';
import { Link } from 'react-router';
import { leaguePath } from '#api/league-path';
import { NavigationDropdown } from '#components/ui/menu-controls';
import { leagueCopy as copy } from '#copy/en/league';
import type { LeagueDirectoryEntry } from '#models/league/league';
import { LeagueStatus } from './league-labels.tsx';
import { sortLeagueEntries } from '#helpers/league-order';
import { DirectoryProgress } from './directory-progress.tsx';

export function DirectoryLeagues({ leagues }: { leagues: readonly LeagueDirectoryEntry[] }) {
  const orderedLeagues = sortLeagueEntries(leagues);
  return (
    <ul className="league-list league-division-grid league-directory-list">
      {orderedLeagues.map(
        ({ id, name, clubCount, season, accent, color, logoId, classification, ecosystem }) => (
          <li className="league-panel league-directory-card" key={id} data-accent={accent}>
            <h2 className="portrait-identity">
              <IdentityMark kind="league" identity={{ logoId, accent, color }} />
              <Link to={leaguePath(id)}>{name}</Link>
            </h2>
            <div className="portrait-identity">
              <EcosystemIcon ecosystem={ecosystem} />
              <ClassBadge classification={classification} />
            </div>
            <p>
              {copy.modes[season.mode]} · {copy.teamCount(clubCount)}
            </p>
            {season.completion && <DirectoryProgress completion={season.completion} />}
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
        ),
      )}
      <ScrubEntry />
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
  return (
    <NavigationDropdown
      label={copy.switchLeague}
      options={[
        ...sortLeagueEntries(leagues).map(({ id, name }) => ({
          id,
          label: name,
          to: leaguePath(id, panel),
          current: id === activeId,
        })),
        { id: 'scrub', label: scrubCopy.title, to: '/scrub', current: activeId === 'scrub' },
      ]}
    />
  );
}
