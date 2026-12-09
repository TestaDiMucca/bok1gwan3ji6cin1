import { Link } from 'react-router';
import { useEffect } from 'react';
import type { SavedGameRoute } from '#api/exhibition';
import { leaguePath, playoffSchedulePath } from '#api/league-path';
import { leagueCopy } from '#copy/en/league';
import { playoffCopy } from '#copy/en/playoffs';
import { portraitCopy } from '#copy/en/portraits';
import type { ToastNotice } from '#components/ui/inline-toast';
import { BoxScore } from '#components/exhibition/box-score/box-score';
import { GameViews } from '#components/exhibition/game-views';
import { Lineup } from '#components/exhibition/lineup';
import { LiveGame, RecentPlays } from '#components/exhibition/live-game';
import { PlayLog } from '#components/exhibition/play-log/play-log';
import { Breadcrumb, type BreadcrumbLink } from '#components/navigation/breadcrumb';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { useExhibition, type FieldAnimation } from '#hooks/use-exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { GamePhase } from '#models/league/league';
import '#styles/game/connection-overlay.css';

export function ExhibitionPage({ game }: { game?: SavedGameRoute }) {
  const {
    exhibition,
    phase,
    seasonNumber,
    animation,
    fieldPlay,
    connectionError,
    starting,
    startError,
    start,
    missing,
    scheduled,
    historyAvailable,
  } = useExhibition(game);
  const startLabel = game?.source === 'scenario' ? copy.startScenario : copy.start;

  return (
    <main className="exhibition-page" id="main-content" tabIndex={-1}>
      <GameHeading game={game} phase={phase} season={seasonNumber} exhibition={exhibition} />
      {connectionError && <ConnectionOverlay />}
      {!exhibition && !connectionError && (
        <GamePlaceholder saved={Boolean(game)} missing={missing} scheduled={scheduled} />
      )}

      {exhibition && (
        <>
          <section className="game-summary" aria-label={copy.gameDetails}>
            <h2>{exhibition.park}</h2>
            <div className="game-controls">
              {exhibition.status === 'waiting' ? (
                <button
                  type="button"
                  disabled={starting || connectionError}
                  onClick={() => void start()}
                >
                  {starting ? copy.starting : startLabel}
                </button>
              ) : (
                <p className="final" role="status">
                  {copy.status[exhibition.status]}
                </p>
              )}
              {startError && exhibition.status === 'waiting' && (
                <p role="alert">{copy.startError}</p>
              )}
            </div>
          </section>

          <ExhibitionContent
            exhibition={exhibition}
            animation={animation}
            fieldPlay={fieldPlay}
            historyAvailable={historyAvailable}
            league={game?.source === 'league' ? game : undefined}
          />
        </>
      )}
    </main>
  );
}

function GameHeading({
  game,
  phase,
  season,
  exhibition,
}: {
  game?: SavedGameRoute;
  phase?: GamePhase;
  season?: number;
  exhibition: ExhibitionSnapshot | null;
}) {
  const title = game ? savedGameTitle(game, exhibition) : copy.title;
  const links = game ? gameBreadcrumb(game, phase, season) : null;

  useEffect(() => {
    if (game) document.title = leagueCopy.pageTitle(title);
  }, [game, title]);

  return (
    <header className="page-header">
      {links && <Breadcrumb links={links} current={title} />}
      <h1>{title}</h1>
      {!game && (
        <nav className="exhibition-entries">
          <Link to="/exhibition/tournament">{playoffCopy.tournament}</Link>
          <Link to="/exhibition/scenarios">{copy.playScenarios}</Link>
          <Link to="/exhibition/portraits">{portraitCopy.title}</Link>
        </nav>
      )}
    </header>
  );
}

function savedGameTitle(game: SavedGameRoute, exhibition: ExhibitionSnapshot | null) {
  if (game.source === 'scenario')
    return copy.scenarioNames[game.id as keyof typeof copy.scenarioNames] ?? copy.playScenarios;
  if (exhibition) return leagueCopy.matchup(exhibition.away.name, exhibition.home.name);
  return game.source === 'tournament' ? playoffCopy.tournamentGame : leagueCopy.game;
}

function gameBreadcrumb(
  { source, leagueId }: SavedGameRoute,
  phase?: GamePhase,
  season?: number,
): readonly BreadcrumbLink[] {
  if (source === 'scenario')
    return [
      { href: '/exhibition', label: leagueCopy.exhibition },
      { href: '/exhibition/scenarios', label: copy.playScenarios },
    ];
  if (source === 'tournament')
    return [
      { href: '/exhibition', label: leagueCopy.exhibition },
      { href: '/exhibition/tournament', label: playoffCopy.tournament },
    ];
  return [
    { href: leaguePath(leagueId), label: leagueCopy.leagueTitle },
    phase === 'postseason'
      ? { href: playoffSchedulePath(leagueId, season?.toString()), label: playoffCopy.title }
      : {
          href: leaguePath(leagueId, season ? `/schedule?season=${season}` : '/schedule'),
          label: leagueCopy.schedule,
        },
  ];
}

function GamePlaceholder({
  saved,
  missing,
  scheduled,
}: {
  saved: boolean;
  missing: boolean;
  scheduled: boolean;
}) {
  if (missing) return <p role="status">{leagueCopy.gameNotFound}</p>;
  if (scheduled) return <p role="status">{leagueCopy.gameScheduled}</p>;
  return <p role="status">{saved ? leagueCopy.loadingGame : copy.loading}</p>;
}

function ConnectionOverlay() {
  return (
    <div className="connection-overlay" role="status" aria-label={copy.connectionLost}>
      <div className="connection-message">
        <h2>{copy.connectionLost}</h2>
        <p>{copy.reconnecting}</p>
      </div>
    </div>
  );
}

function ExhibitionContent({
  exhibition,
  animation,
  fieldPlay,
  historyAvailable,
  league,
}: {
  exhibition: ExhibitionSnapshot;
  animation: FieldAnimation | null;
  fieldPlay: ToastNotice | null;
  historyAvailable: boolean;
  league?: Pick<SavedGameRoute, 'leagueId'>;
}) {
  if (exhibition.status === 'final' && exhibition.result.forfeit)
    return (
      <ForfeitedGame exhibition={exhibition} league={league} historyAvailable={historyAvailable} />
    );
  if (exhibition.status === 'final' && !historyAvailable) {
    return (
      <>
        <p className="league-status">{leagueCopy.historyExpired}</p>
        <BoxScore exhibition={exhibition} league={league} />
      </>
    );
  }
  switch (exhibition.status) {
    case 'playing':
    case 'final':
      return (
        <>
          {exhibition.status === 'playing' ? <LiveGame exhibition={exhibition} /> : null}
          <GameViews exhibition={exhibition} animation={animation} fieldPlay={fieldPlay} />
          <BoxScore exhibition={exhibition} league={league} />
          {exhibition.status === 'playing' ? (
            <RecentPlays exhibition={exhibition} />
          ) : (
            <PlayLog exhibition={exhibition} />
          )}
        </>
      );
    case 'failed':
      return <p role="alert">{copy.stopped}</p>;
    case 'waiting':
      return (
        <div className="lineups">
          <Lineup team={exhibition.away} side="away" />
          <Lineup team={exhibition.home} side="home" />
        </div>
      );
  }
}

function ForfeitedGame({
  exhibition,
  league,
  historyAvailable,
}: {
  exhibition: Extract<ExhibitionSnapshot, { status: 'final' }>;
  league?: Pick<SavedGameRoute, 'leagueId'>;
  historyAvailable: boolean;
}) {
  const { result } = exhibition;
  const forfeit = result.forfeit!;
  const winner = forfeit.losingSide === 'away' ? exhibition.home : exhibition.away;
  return (
    <>
      <section className="league-panel">
        <h2>{copy.forfeitResult(winner.name, exhibition[forfeit.losingSide].name)}</h2>
        <p>
          {forfeit.stage === 'pregame'
            ? copy.forfeitPregame
            : copy.forfeitInning(forfeit.inning, result.away.runs, result.home.runs)}
        </p>
      </section>
      {forfeit.countsStats && <BoxScore exhibition={exhibition} league={league} />}
      {forfeit.stage === 'inGame' &&
        (historyAvailable ? (
          <PlayLog exhibition={exhibition} />
        ) : (
          <p className="league-status">{leagueCopy.historyExpired}</p>
        ))}
    </>
  );
}
