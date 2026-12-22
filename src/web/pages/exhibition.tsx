import { useLeagueDirectory } from '#hooks/use-league';
import { Ballpark } from '#components/exhibition/field/ballpark';
import { PageLayout, PageHeader } from '#components/layout/page';
import { useEffect } from 'react';
import type { SavedGameRoute } from '#api/exhibition';
import { leaguePath, playoffSchedulePath } from '#api/league-path';
import { leagueCopy } from '#copy/en/league';
import { playoffCopy } from '#copy/en/playoffs';
import type { ToastNotice } from '#components/ui/inline-toast';
import { BoxScore } from '#components/exhibition/box-score/box-score';
import { ExhibitionSetupControls } from '#components/exhibition/exhibition-setup';
import { ExhibitionMatchup } from '#components/exhibition/exhibition-matchup';
import { GameViews } from '#components/exhibition/game-views';
import { Lineup } from '#components/exhibition/lineup';
import { LiveGame, RecentPlays } from '#components/exhibition/live-game';
import { PlayLog } from '#components/exhibition/play-log/play-log';
import { Breadcrumb, type BreadcrumbLink } from '#components/navigation/breadcrumb';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import {
  useExhibition,
  type FieldAnimation,
  type PitchIntervalSignal,
} from '#hooks/use-exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { GamePhase } from '#models/league/league';
import '#styles/game/connection-overlay.css';
import { LoadingStatus } from '#components/ui/loading-status';
import { Notify } from '#components/ui/notify';
import { useExhibitionSetup } from '#hooks/use-exhibition-setup';
import { useEditorSession } from '#components/management/session';
import { GameModifierBadge } from '#components/exhibition/modifier-badges';
import { LeagueGamePreview } from '#components/exhibition/league-game-preview';
import { OppositionReport } from '#components/exhibition/opposition-report';
import type { ExhibitionPreview } from '#models/exhibition-setup';
import { IdentityMark } from '#components/portraits/appearance';

export function ExhibitionPage({ game }: { game?: SavedGameRoute }) {
  const view = useExhibition(game);
  const { exhibition } = view;
  const { session } = useEditorSession();
  const admin = session?.account.role === 'admin' && !session.account.mustChange;
  const setup = useExhibitionSetup(!game && exhibition?.status === 'waiting');

  return (
    <PageLayout wide>
      <GameIntro view={view} game={game} admin={admin} />
      {exhibition && (
        <ExhibitionBody
          view={view}
          exhibition={exhibition}
          game={game}
          setup={setup}
          admin={admin}
        />
      )}
      {admin && (view.adminModifiers?.opposition || view.gamePreview?.adminOpposition) && (
        <OppositionReport
          reports={view.adminModifiers?.opposition ?? view.gamePreview?.adminOpposition ?? []}
        />
      )}
    </PageLayout>
  );
}

function GameIntro({
  view,
  game,
  admin,
}: {
  view: ReturnType<typeof useExhibition>;
  game?: SavedGameRoute;
  admin: boolean;
}) {
  const {
    adminModifiers,
    exhibition,
    phase,
    seasonNumber,
    leagueLogo,
    gamePreview,
    connectionError,
    missing,
    scheduled,
  } = view;
  return (
    <>
      <GameHeading
        game={game}
        phase={phase}
        season={seasonNumber}
        leagueLogo={leagueLogo}
        exhibition={exhibition}
        preview={gamePreview?.projected}
        adminModifiers={admin ? adminModifiers : undefined}
      />
      {connectionError && <ConnectionOverlay />}
      {!exhibition && gamePreview && <LeagueGamePreview preview={gamePreview} />}
      {!exhibition && !gamePreview && !connectionError && (
        <GamePlaceholder saved={Boolean(game)} missing={missing} scheduled={scheduled} />
      )}
    </>
  );
}

function ExhibitionBody({
  view,
  exhibition,
  game,
  setup,
  admin,
}: {
  view: ReturnType<typeof useExhibition>;
  exhibition: NonNullable<ReturnType<typeof useExhibition>['exhibition']>;
  game?: SavedGameRoute;
  setup: ReturnType<typeof useExhibitionSetup>;
  admin: boolean;
}) {
  const {
    adminModifiers,
    animation,
    pitchInterval,
    fieldReady,
    fieldInactiveDelayMs,
    fieldNotices,
    expireFieldNotice,
    connectionError,
    starting,
    startError,
    start,
    resetError,
    reset,
    historyAvailable,
    allStar,
  } = view;
  return (
    <>
      <ExhibitionSummary
        exhibition={exhibition}
        game={game}
        setup={setup}
        starting={starting}
        startError={startError}
        connectionError={connectionError}
        start={start}
        resetError={resetError}
        reset={reset}
      />

      <ExhibitionContent
        exhibition={exhibition}
        adminModifiers={admin ? adminModifiers : undefined}
        animation={animation}
        pitchInterval={pitchInterval}
        fieldReady={fieldReady}
        fieldInactiveDelayMs={fieldInactiveDelayMs}
        fieldNotices={fieldNotices}
        onFieldNoticeExpire={expireFieldNotice}
        historyAvailable={historyAvailable}
        hideTeamLink={allStar}
        league={game?.source === 'league' ? game : undefined}
        hideLineups={hideWaitingLineups(game, exhibition, setup)}
        fixtureMatchup={!game && setup.state.status === 'ready' && !setup.state.value.away}
      />
    </>
  );
}

function hideWaitingLineups(
  game: SavedGameRoute | undefined,
  exhibition: ExhibitionSnapshot,
  setup: ReturnType<typeof useExhibitionSetup>,
) {
  return (
    !game &&
    exhibition.status === 'waiting' &&
    (setup.state.status !== 'ready' || Boolean(setup.state.value.away))
  );
}

function ExhibitionSummary({
  exhibition,
  game,
  setup,
  starting,
  startError,
  connectionError,
  start,
  resetError,
  reset,
}: {
  exhibition: ExhibitionSnapshot;
  game?: SavedGameRoute;
  setup: ReturnType<typeof useExhibitionSetup>;
  starting: boolean;
  startError: boolean;
  connectionError: boolean;
  start: ReturnType<typeof useExhibition>['start'];
  resetError: boolean;
  reset: ReturnType<typeof useExhibition>['reset'];
}) {
  const canReset = isResettable(game, exhibition);
  return (
    <section className="game-summary" aria-label={copy.gameDetails}>
      {!hideWaitingLineups(game, exhibition, setup) && <h2>{exhibition.park}</h2>}
      <p className="game-summary-rules">
        {copy.regulationInnings(exhibition.rules.regulationInnings)}
        {exhibition.rules.mercyRule && (
          <>
            {' '}
            ·{' '}
            {copy.mercyRuleSummary(
              exhibition.rules.mercyRule.runsAhead,
              exhibition.rules.mercyRule.afterInning,
              exhibition.rules.mercyRule.postseason,
            )}
          </>
        )}
        {exhibition.rules.generalDesignatedHitter && <> · {copy.generalDesignatedHitter}</>}
        {exhibition.rules.continuousBattingOrder && <> · {copy.continuousBattingOrder}</>}
      </p>
      <div
        className={
          !game && exhibition.status === 'waiting'
            ? 'game-controls exhibition-controls'
            : canReset
              ? 'game-controls exhibition-final-controls'
              : 'game-controls'
        }
      >
        {exhibition.status === 'waiting' ? (
          <ExhibitionStart
            game={game}
            setup={setup}
            starting={starting}
            connectionError={connectionError}
            start={start}
          />
        ) : (
          <>
            <p className="final" role="status">
              {copy.status[exhibition.lifecycle ?? exhibition.status]}
            </p>
            {canReset && (
              <button
                type="button"
                disabled={starting || connectionError}
                onClick={() => {
                  setup.retry();
                  void reset();
                }}
              >
                {copy.newExhibition}
              </button>
            )}
          </>
        )}
        <Notify
          kind="error"
          message={
            startError && exhibition.status === 'waiting'
              ? copy.startError
              : resetError && exhibition.status === 'final'
                ? copy.resetError
                : undefined
          }
        />
      </div>
    </section>
  );
}

function isResettable(game: SavedGameRoute | undefined, exhibition: ExhibitionSnapshot) {
  return !game && exhibition.status === 'final' && !exhibition.lifecycle;
}

function ExhibitionStart({
  game,
  setup,
  starting,
  connectionError,
  start,
}: {
  game?: SavedGameRoute;
  setup: ReturnType<typeof useExhibitionSetup>;
  starting: boolean;
  connectionError: boolean;
  start: ReturnType<typeof useExhibition>['start'];
}) {
  if (game)
    return (
      <button type="button" disabled={starting || connectionError} onClick={() => void start()}>
        {starting ? copy.starting : game.source === 'scenario' ? copy.startScenario : copy.start}
      </button>
    );
  if (setup.state.status === 'loading') return <LoadingStatus>{copy.loading}</LoadingStatus>;
  if (setup.state.status === 'error')
    return (
      <p role="alert">
        {copy.setupError} <button onClick={setup.retry}>{copy.retry}</button>
      </p>
    );
  return (
    <ExhibitionSetupControls
      setup={setup.state.value}
      disabled={starting || connectionError}
      starting={starting}
      start={(selection) => void start(selection)}
    />
  );
}

function GameHeading({
  game,
  phase,
  season,
  leagueLogo,
  exhibition,
  preview,
  adminModifiers,
}: {
  game?: SavedGameRoute;
  phase?: GamePhase;
  season?: number;
  leagueLogo?: Pick<import('#api/exhibition').SavedGameUpdate, 'logoId' | 'accent' | 'color'>;
  exhibition: ExhibitionSnapshot | null;
  preview?: ExhibitionPreview;
  adminModifiers?: import('#models/game-modifiers').AdminGameModifiers;
}) {
  const title = game ? savedGameTitle(game, exhibition, preview) : copy.title;
  const links = game ? gameBreadcrumb(game, phase, season) : null;

  useEffect(() => {
    if (game) document.title = leagueCopy.pageTitle(title);
  }, [game, title]);

  return (
    <PageHeader>
      {game?.source === 'league' ? (
        <LeagueGameBreadcrumb game={game} phase={phase} season={season} title={title} />
      ) : (
        links && <Breadcrumb links={links} current={title} />
      )}
      <h1 className="portrait-identity">
        {game?.source === 'league' && leagueLogo && (
          <IdentityMark kind="league" identity={leagueLogo} />
        )}
        {title}
        <GameModifierBadge modifiers={adminModifiers} teams={exhibition ?? undefined} />
      </h1>
    </PageHeader>
  );
}

function savedGameTitle(
  game: SavedGameRoute,
  exhibition: ExhibitionSnapshot | null,
  preview?: ExhibitionPreview,
) {
  if (game.source === 'scenario')
    return copy.scenarioNames[game.id as keyof typeof copy.scenarioNames] ?? copy.playScenarios;
  if (exhibition) return leagueCopy.matchup(exhibition.away.name, exhibition.home.name);
  if (preview) return leagueCopy.matchup(preview.away.name, preview.home.name);
  return game.source === 'tournament' ? playoffCopy.tournamentGame : leagueCopy.game;
}

function gameBreadcrumb(
  { source, leagueId }: SavedGameRoute,
  phase?: GamePhase,
  season?: number,
  leagueName: string = leagueCopy.leagueTitle,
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
    { href: '/leagues', label: leagueCopy.directory },
    { href: leaguePath(leagueId), label: leagueName },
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
  return <LoadingStatus>{saved ? leagueCopy.loadingGame : copy.loading}</LoadingStatus>;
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

export function ExhibitionContent({
  exhibition,
  adminModifiers,
  animation,
  pitchInterval,
  fieldReady,
  fieldInactiveDelayMs,
  fieldNotices,
  onFieldNoticeExpire,
  historyAvailable,
  league,
  worldPlayers,
  hideLineups = false,
  fixtureMatchup = false,
  hideTeamLink = false,
}: {
  exhibition: ExhibitionSnapshot;
  adminModifiers?: import('#models/game-modifiers').AdminGameModifiers;
  animation: FieldAnimation | null;
  pitchInterval?: PitchIntervalSignal | null;
  fieldReady: boolean;
  fieldInactiveDelayMs: number;
  fieldNotices: readonly ToastNotice[];
  onFieldNoticeExpire?: (notice: ToastNotice) => void;
  historyAvailable: boolean;
  league?: Pick<SavedGameRoute, 'leagueId'>;
  worldPlayers?: boolean;
  hideLineups?: boolean;
  fixtureMatchup?: boolean;
  hideTeamLink?: boolean;
}) {
  if (isWarming(exhibition))
    return (
      <>
        <p role="status">{copy.status.warming}</p>
        <Ballpark
          exhibition={exhibition}
          animation={null}
          fieldReady={fieldReady}
          fieldInactiveDelayMs={0}
          fieldNotices={[]}
        />
      </>
    );
  if (exhibition.status === 'final' && exhibition.result.forfeit && !exhibition.lifecycle)
    return (
      <ForfeitedGame
        exhibition={exhibition}
        league={league}
        hideTeamLink={hideTeamLink}
        historyAvailable={historyAvailable}
        adminModifiers={adminModifiers}
      />
    );
  if (exhibition.status === 'final' && !historyAvailable) {
    return (
      <>
        <p className="league-status">{leagueCopy.historyExpired}</p>
        <BoxScore
          exhibition={exhibition}
          league={league}
          worldPlayers={worldPlayers}
          hideTeamLink={hideTeamLink}
          adminModifiers={adminModifiers}
        />
      </>
    );
  }
  switch (exhibition.status) {
    case 'playing':
    case 'final':
      return (
        <>
          {exhibition.status === 'playing' ? (
            <LiveGame exhibition={exhibition} worldPlayers={worldPlayers} />
          ) : null}
          <GameViews
            exhibition={exhibition}
            animation={animation}
            pitchInterval={pitchInterval}
            fieldReady={fieldReady}
            fieldInactiveDelayMs={fieldInactiveDelayMs}
            fieldNotices={fieldNotices}
            onFieldNoticeExpire={onFieldNoticeExpire}
          />
          <BoxScore
            exhibition={exhibition}
            league={league}
            worldPlayers={worldPlayers}
            hideTeamLink={hideTeamLink}
            adminModifiers={adminModifiers}
          />
          {exhibition.status === 'playing' ? (
            <RecentPlays exhibition={exhibition} adminModifiers={adminModifiers} />
          ) : (
            <PlayLog exhibition={exhibition} adminModifiers={adminModifiers} />
          )}
        </>
      );
    case 'failed':
      return <p role="alert">{copy.stopped}</p>;
    case 'waiting':
      return (
        <WaitingLineups exhibition={exhibition} hidden={hideLineups} matchup={fixtureMatchup} />
      );
  }
}

function WaitingLineups({
  exhibition,
  hidden,
  matchup,
}: {
  exhibition: ExhibitionSnapshot;
  hidden: boolean;
  matchup: boolean;
}) {
  if (hidden) return null;
  if (matchup) return <ExhibitionMatchup preview={exhibition} worldPlayers={false} />;
  return (
    <div className="lineups">
      <Lineup team={exhibition.away} side="away" />
      <Lineup team={exhibition.home} side="home" />
    </div>
  );
}

function isWarming(exhibition: ExhibitionSnapshot): exhibition is Extract<
  ExhibitionSnapshot,
  { status: 'playing' | 'final' }
> & {
  lifecycle: 'warming';
} {
  return (
    exhibition.lifecycle === 'warming' &&
    (exhibition.status === 'playing' || exhibition.status === 'final')
  );
}

function ForfeitedGame({
  exhibition,
  league,
  historyAvailable,
  adminModifiers,
  hideTeamLink,
}: {
  exhibition: Extract<ExhibitionSnapshot, { status: 'final' }>;
  league?: Pick<SavedGameRoute, 'leagueId'>;
  worldPlayers?: boolean;
  historyAvailable: boolean;
  adminModifiers?: import('#models/game-modifiers').AdminGameModifiers;
  hideTeamLink?: boolean;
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
      {forfeit.countsStats && (
        <BoxScore
          exhibition={exhibition}
          league={league}
          adminModifiers={adminModifiers}
          hideTeamLink={hideTeamLink}
        />
      )}
      {forfeit.stage === 'inGame' &&
        (historyAvailable ? (
          <PlayLog exhibition={exhibition} adminModifiers={adminModifiers} />
        ) : (
          <p className="league-status">{leagueCopy.historyExpired}</p>
        ))}
    </>
  );
}

function LeagueGameBreadcrumb({
  game,
  phase,
  season,
  title,
}: {
  game: SavedGameRoute;
  phase?: GamePhase;
  season?: number;
  title: string;
}) {
  const { result } = useLeagueDirectory();
  const league =
    result.status === 'ready'
      ? result.value?.find(({ id }) => id === (game.leagueId ?? 'continental'))
      : undefined;
  return <Breadcrumb links={gameBreadcrumb(game, phase, season, league?.name)} current={title} />;
}
