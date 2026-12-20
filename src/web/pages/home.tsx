import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router';
import { PageLayout } from '#components/layout/page';
import { IdentityMark } from '#components/portraits/appearance';
import { Headlines } from '#components/news/headlines';
import { SlateGames } from '#components/league/league-schedule';
import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import { LeagueScope } from '#hooks/use-league-scope';
import { usePollingRead } from '#hooks/use-polling-read';
import { readHomeStreakLeaders, readLeagueSchedule } from '#api/league';
import { readScoresOverview } from '#api/scores';
import { leaguePath } from '#api/league-path';
import { leagueCopy } from '#copy/en/league';
import { homeCopy as copy } from '#copy/en/home';
import { formatInnings } from '#helpers/statistics/stat-rates';
import type { HomeStreakLeader } from '#models/home';
import type { LeagueDirectoryEntry } from '#models/league/league';
import type { HomeScoreGame } from './home.ts';
import { refreshHomeGames, selectHomeGames } from './home.ts';
import '#styles/league.css';
import '#styles/home.css';

export function HomePage() {
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 32));
  const selection = useRef<HomeScoreGame[]>([]);
  const readScores = useCallback(
    async (signal: AbortSignal) => {
      const { leagues, overviews } = await readScoresOverview(signal);
      if (signal.aborted) return selection.current;
      const previous = selection.current;
      const next = previous.length
        ? refreshHomeGames(selection.current, leagues, overviews)
        : selectHomeGames(leagues, overviews, seed);
      const updated = previous.length ? await refreshMissingScores(previous, next, signal) : next;
      if (!signal.aborted) selection.current = updated;
      return selection.current;
    },
    [seed],
  );
  const scoreState = usePollingRead(readScores, 5000, true);
  const scores = scoreState.result.status === 'ready' ? (scoreState.result.value ?? []) : [];
  const streakState = usePollingRead(readHomeStreakLeaders, 30_000, true);
  return (
    <PageLayout className="home-page">
      <h1 className="visually-hidden">{copy.home}</h1>
      {(scoreState.stale || streakState.stale) && (
        <p role="status">
          {leagueCopy.staleRead}{' '}
          <button
            type="button"
            onClick={() => {
              if (scoreState.stale) scoreState.retry();
              if (streakState.stale) streakState.retry();
            }}
          >
            {leagueCopy.retry}
          </button>
        </p>
      )}
      <HomeScores state={scoreState.result.status} scores={scores} retry={scoreState.retry} />
      <div className="home-activity-grid">
        <Headlines initialScope="world" scopeOptions={['world', 'league', 'all']} />
        <HomeStreaks
          state={streakState.result.status}
          leaders={streakState.result.status === 'ready' ? streakState.result.value : undefined}
          retry={streakState.retry}
        />
      </div>
    </PageLayout>
  );
}

async function refreshMissingScores(
  previous: readonly HomeScoreGame[],
  current: HomeScoreGame[],
  signal: AbortSignal,
): Promise<HomeScoreGame[]> {
  return Promise.all(
    current.map(async (entry, index) => {
      if (entry !== previous[index] || entry.game.status?.state === 'final') return entry;
      try {
        // A game can leave the overview when the league advances to another slate.
        const schedule = await readLeagueSchedule(
          entry.league.id,
          'current',
          null,
          String(entry.slate),
          null,
          signal,
          String(entry.league.season.number),
        );
        const game = schedule?.slates
          .flatMap((slate) => slate.games)
          .find(({ id }) => id === entry.game.id);
        return game ? { ...entry, game } : entry;
      } catch {
        return entry;
      }
    }),
  );
}

function HomeScores({
  state,
  scores,
  retry,
}: {
  state: 'loading' | 'error' | 'ready';
  scores: readonly HomeScoreGame[];
  retry: () => void;
}) {
  return (
    <section className="league-panel home-scores" aria-labelledby="home-scores-title">
      <h2 id="home-scores-title">{copy.scores}</h2>
      {state === 'loading' ? (
        <LoadingStatus>{leagueCopy.loadingDirectory}</LoadingStatus>
      ) : state === 'error' ? (
        <ReadError message={leagueCopy.directoryError} retry={retry} />
      ) : scores.length === 0 ? (
        <p>{copy.noGames}</p>
      ) : (
        <div className="home-score-grid">
          {groupScores(scores).map(({ league, slate, games }) => (
            <LeagueScope.Provider key={`${league.id}/${slate}`} value={league.id}>
              <section className="home-score-league">
                <h3 className="portrait-identity">
                  <IdentityMark
                    kind="league"
                    identity={{
                      logoId: league.logoId,
                      accent: league.accent,
                      color: league.color,
                    }}
                  />
                  <Link to={leaguePath(league.id)}>{league.name}</Link>
                </h3>
                <p className="home-score-slate">{leagueCopy.slate(league.season.mode, slate)}</p>
                <SlateGames games={games} paused={league.season.progress?.state === 'paused'} />
              </section>
            </LeagueScope.Provider>
          ))}
        </div>
      )}
    </section>
  );
}

function groupScores(scores: readonly HomeScoreGame[]) {
  const groups = new Map<
    string,
    { league: LeagueDirectoryEntry; slate: number; games: HomeScoreGame['game'][] }
  >();
  for (const { league, slate, game } of scores) {
    const key = `${league.id}/${slate}`;
    const group = groups.get(key) ?? { league, slate, games: [] };
    group.games.push(game);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function HomeStreaks({
  state,
  leaders,
  retry,
}: {
  state: 'loading' | 'error' | 'ready';
  leaders?: Awaited<ReturnType<typeof readHomeStreakLeaders>>;
  retry: () => void;
}) {
  return (
    <section className="league-panel home-streaks" aria-labelledby="home-streaks-title">
      <h2 id="home-streaks-title">{copy.activeStreaks}</h2>
      {state === 'loading' ? (
        <p>{copy.streaksLoading}</p>
      ) : state === 'error' ? (
        <ReadError message={copy.streaksError} retry={retry} />
      ) : !leaders?.ready ? (
        <p>{copy.streaksLoading}</p>
      ) : leaders.hitting.length === 0 && leaders.scorelessPitching.length === 0 ? (
        <p>{copy.noStreaks}</p>
      ) : (
        <div className="home-streak-grid">
          <HomeStreakList title={copy.hittingStreaks} players={leaders.hitting} pitching={false} />
          <HomeStreakList
            title={copy.scorelessStreaks}
            players={leaders.scorelessPitching}
            pitching
          />
        </div>
      )}
    </section>
  );
}

function HomeStreakList({
  title,
  players,
  pitching,
}: {
  title: string;
  players: readonly HomeStreakLeader[];
  pitching: boolean;
}) {
  return (
    <section className="home-streak-group">
      <h3>{title}</h3>
      {players.length ? (
        <ol className="home-streak-list">
          {players.map((leader) => (
            <li key={leader.playerId}>
              <Link to={`/player/${encodeURIComponent(leader.playerId)}`}>{leader.playerName}</Link>
              <strong>
                {pitching
                  ? copy.scorelessInnings(formatInnings(leader.value))
                  : copy.streakGames(leader.value)}
              </strong>
              <span>
                <Link
                  to={leaguePath(leader.leagueId, `/teams/${encodeURIComponent(leader.teamId)}`)}
                >
                  {copy.league(leader.teamName, leader.leagueName)}
                </Link>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p>{copy.noStreaks}</p>
      )}
    </section>
  );
}
