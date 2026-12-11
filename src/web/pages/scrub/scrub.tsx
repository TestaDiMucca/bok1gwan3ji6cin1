import { LeagueSwitcher } from '#components/league/league-directory';
import { useLeagueDirectory } from '#hooks/use-league';
import type { ScrubOverview } from '#models/scrub';
import { NavLink, useLocation } from 'react-router';
import { Sprout } from 'lucide-react';
import { ScrubPlayers, ScrubPool } from './scrub-players.tsx';
import { PageLayout, PageHeader } from '#components/layout/page';
import { ExhibitionContent } from '#pages/exhibition';
import { ReadError } from '#components/league/read-error';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { usePollingRead } from '#hooks/use-polling-read';
import { readScrub } from '#api/scrub';
import { scrubCopy as copy } from '#copy/en/scrub';
import { leagueCopy } from '#copy/en/league';
import '#styles/league.css';
import '#styles/game/connection-overlay.css';

export function ScrubPage() {
  const { result, retry } = usePollingRead(readScrub, 1000);
  const leagues = useLeagueDirectory();
  const players = useLocation().pathname.endsWith('/players');
  const value = result.status === 'ready' ? result.value : null;
  return (
    <PageLayout className="league-page" accent="forest">
      <PageHeader className="league-context-heading">
        <Breadcrumb
          links={[
            { href: '/leagues', label: leagueCopy.directory },
            ...(players ? [{ href: '/scrub', label: copy.title }] : []),
          ]}
          current={players ? copy.players : copy.title}
        />
        <div className="league-context-heading-content">
          <div>
            <h1 className="portrait-identity">
              <Sprout className="portrait-sample-mark" size={28} aria-hidden="true" />
              {copy.title}
            </h1>
          </div>
          {leagues.result.status === 'ready' && leagues.result.value && (
            <LeagueSwitcher leagues={leagues.result.value} activeId="scrub" panel="" />
          )}
        </div>
      </PageHeader>
      <nav className="league-nav" aria-label={leagueCopy.leagueNavigation}>
        <NavLink to="/scrub" end>
          {copy.games}
        </NavLink>
        <NavLink to="/scrub/players">{copy.players}</NavLink>
      </nav>
      {result.status === 'error' && <ReadError message={copy.error} retry={retry} />}
      {value && (
        <div className="league-sections">
          <ScrubStatus value={value} />
          {players ? (
            <ScrubPlayerTab value={value} />
          ) : (
            value.game && (
              <ExhibitionContent
                key={value.game.id}
                exhibition={value.game.snapshot}
                animation={null}
                fieldReady
                fieldInactiveDelayMs={0}
                fieldNotices={[]}
                historyAvailable
                worldPlayers
              />
            )
          )}
        </div>
      )}
    </PageLayout>
  );
}

function ScrubStatus({ value }: { value: ScrubOverview }) {
  const live = value.game?.snapshot.status === 'playing';
  const hasStatus = [
    value.missingPlayers > 0,
    value.paused,
    !value.settings.enabled,
    value.settings.lastOutcome === 'skipped',
    value.failed,
  ].some(Boolean);
  if (live && !hasStatus) return null;
  return (
    <section className="league-panel">
      {value.missingPlayers > 0 && <p role="status">{copy.missingPlayers(value.missingPlayers)}</p>}
      {!live && value.nextAt !== undefined && (
        <p>
          <strong>{copy.nextIn(secondsUntil(value.nextAt, value.now))}</strong>
        </p>
      )}
      {!live && value.lineupsAt !== undefined && (
        <p>
          {value.lineups
            ? copy.lineupsReady
            : copy.lineupsIn(secondsUntil(value.lineupsAt, value.now))}
        </p>
      )}
      {value.paused && <p role="status">{copy.paused}</p>}
      {!value.settings.enabled && <p>{copy.disabled}</p>}
      {value.settings.lastOutcome === 'skipped' && <p>{copy.skipped}</p>}
      {value.failed && <p role="alert">{copy.failed}</p>}
    </section>
  );
}

function secondsUntil(at: number, now: number) {
  return Math.max(0, Math.ceil((at - now) / 1000));
}
function ScrubPlayerTab({ value }: { value: ScrubOverview }) {
  if (value.lineups) return <ScrubPlayers roster={value.lineups} />;
  const game = value.game?.snapshot;
  return game?.status === 'playing' ? (
    <ScrubPlayers roster={game} score={game.boxScore} />
  ) : (
    <ScrubPool players={value.pool} />
  );
}
