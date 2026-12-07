import { leaguePath } from '#api/league-path';
import { leagueCopy as copy } from '#copy/en/league';
import type { LeagueDirectoryEntry } from '#models/league';
import { LeagueStatus } from './league-labels.tsx';

export function DirectoryLeagues({ leagues }: { leagues: readonly LeagueDirectoryEntry[] }) {
  return (
    <ul className="league-list league-division-grid league-directory-list">
      {leagues.map(({ id, name, clubCount, season, accent }) => (
        <li className="league-panel league-directory-card" key={id} data-accent={accent}>
          <h2><a href={leaguePath(id)}>{name}</a></h2>
          <p>{copy.modes[season.mode]} · {copy.teamCount(clubCount)}</p>
          <p>{copy.season(season.number)}{season.progress && <> · <LeagueStatus state={season.progress.state} /></>}</p>
        </li>
      ))}
    </ul>
  );
}

export function LeagueSwitcher({ leagues, activeId }: { leagues: readonly LeagueDirectoryEntry[]; activeId: string }) {
  if (leagues.length < 2) return null;

  return (
    <details className="league-switcher">
      <summary>{copy.switchLeague}</summary>
      <ul className="league-list">
        {leagues.map(({ id, name }) => <li key={id}><a href={leaguePath(id)} aria-current={id === activeId ? 'location' : undefined}>{name}</a></li>)}
      </ul>
    </details>
  );
}
