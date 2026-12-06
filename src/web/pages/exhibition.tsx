import { BoxScore } from '#components/exhibition/box-score';
import { GameViews } from '#components/exhibition/game-views';
import { Lineup } from '#components/exhibition/lineup';
import { LiveGame, RecentPlays } from '#components/exhibition/live-game';
import { PlayLog } from '#components/exhibition/play-log';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { useExhibition } from '#hooks/use-exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { GamePitchEvent } from '#models/game-result';
import '#styles/connection-overlay.css';

export function ExhibitionPage() {
  const { exhibition, animation, connectionError, starting, startError, start } = useExhibition();

  return (
    <main className="exhibition-page">
      <header className="page-header">
        <p className="brand">{copy.brand}</p>
        <h1>{copy.title}</h1>
      </header>

      {connectionError && <ConnectionOverlay />}
      {!exhibition && !connectionError && <p role="status">{copy.loading}</p>}

      {exhibition && (
        <>
          <section className="game-summary" aria-label={copy.gameDetails}>
            <div>
              <h2>{exhibition.park}</h2>
              <p>
                {copy.regulationInnings(exhibition.rules.regulationInnings)} ·{' '}
                {exhibition.rules.designatedHitter ? copy.designatedHitter : copy.pitchersBat} ·{' '}
                {exhibition.rules.automaticRunner ? copy.automaticRunner : copy.standardExtras}
              </p>
            </div>
            <div className="game-controls">
              {exhibition.status === 'waiting' ? (
                <button type="button" disabled={starting || connectionError} onClick={() => void start()}>
                  {starting ? copy.starting : copy.start}
                </button>
              ) : (
                <p className="final" role="status">{copy.status[exhibition.status]}</p>
              )}
              {startError && exhibition.status === 'waiting' && (
                <p role="alert">{copy.startError}</p>
              )}
            </div>
          </section>

          <ExhibitionContent exhibition={exhibition} animation={animation} />
        </>
      )}
    </main>
  );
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

function ExhibitionContent({ exhibition, animation }: { exhibition: ExhibitionSnapshot; animation: GamePitchEvent | null }) {
  switch (exhibition.status) {
    case 'playing':
    case 'final':
      return (
        <>
          {exhibition.status === 'playing' ? <LiveGame exhibition={exhibition} animation={animation} /> : <GameViews exhibition={exhibition} animation={animation} />}
          <BoxScore exhibition={exhibition} />
          {exhibition.status === 'playing' ? <RecentPlays exhibition={exhibition} /> : <PlayLog exhibition={exhibition} />}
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
