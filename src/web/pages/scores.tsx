import { useCallback } from 'react';
import { Link } from 'react-router';
import { PageHeader, PageLayout } from '#components/layout/page';
import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import { SlateGames } from '#components/league/league-schedule';
import { IdentityMark } from '#components/portraits/appearance';
import { leaguePath } from '#api/league-path';
import { readLeague, readLeagueDirectory } from '#api/league';
import { usePollingRead } from '#hooks/use-polling-read';
import { LeagueScope } from '#hooks/use-league-scope';
import { leagueCopy as copy } from '#copy/en/league';
import { scoresLeagueCards } from './scores.ts';
import '#styles/league.css';

export function ScoresPage() {
  const read = useCallback(async (signal: AbortSignal) => {
    const leagues = (await readLeagueDirectory(signal)) ?? [];
    const overviewEntries = await Promise.all(
      leagues.map(async ({ id }) => [id, await readLeague(id, signal)] as const),
    );
    return { leagues, overviews: new Map(overviewEntries) };
  }, []);
  const { result, retry } = usePollingRead(read, 5000, true);
  const cards =
    result.status === 'ready' && result.value
      ? scoresLeagueCards(result.value.leagues, result.value.overviews)
      : [];

  return (
    <PageLayout className="league-page scores-page">
      <PageHeader>
        <h1>{copy.scoresTitle}</h1>
      </PageHeader>
      {result.status === 'loading' && <LoadingStatus>{copy.loading}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.directoryError} retry={retry} />}
      {result.status === 'ready' &&
        (cards.length ? (
          <div className="league-sections">
            {cards.map(({ league, slate, games, hasMore }) => (
              <LeagueScope.Provider key={league.id} value={league.id}>
                <section className="league-panel scores-league-card">
                  <div className="league-panel-heading">
                    <div className="scores-league-heading">
                      <h2 className="portrait-identity">
                        <IdentityMark
                          kind="league"
                          identity={{
                            logoId: league.logoId,
                            accent: league.accent,
                            color: league.color,
                          }}
                        />
                        <Link to={leaguePath(league.id)}>{league.name}</Link>
                      </h2>
                      <p className="league-slate-count">
                        {copy.slateOf(league.season.mode, slate.number, slate.totalSlates)}
                      </p>
                    </div>
                  </div>
                  <SlateGames games={games} paused={league.season.progress?.state === 'paused'} />
                  {hasMore && (
                    <div className="scores-see-all">
                      <Link
                        to={leaguePath(
                          league.id,
                          `/schedule?slate=${slate.number}#slate-${slate.number}`,
                        )}
                      >
                        {copy.seeAll}
                      </Link>
                    </div>
                  )}
                </section>
              </LeagueScope.Provider>
            ))}
          </div>
        ) : (
          <p>{copy.noScores}</p>
        ))}
    </PageLayout>
  );
}
