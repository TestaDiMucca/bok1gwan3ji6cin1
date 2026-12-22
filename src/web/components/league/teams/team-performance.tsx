import { TeamTimeline } from './team-timeline.tsx';
import { useCallback } from 'react';
import { readTeamPerformance } from '#api/league';
import { useLeagueId } from '#hooks/use-league-scope';
import { usePollingRead } from '#hooks/use-polling-read';
import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import { leagueCopy } from '#copy/en/league';
import { teamPerformanceCopy as copy } from '#copy/en/team-performance';
import { statsCopy } from '#copy/en/statistics';
import { formatInnings, formatRate } from '#helpers/statistics/stat-rates';
import { PlayerThumbnail } from '#components/portraits/appearance';
import { PlayerLink } from '../player/league-stats.tsx';
import { BatterRosterStats, PitcherRosterStats } from './roster-stats.tsx';
import type { LeagueTeamSummary } from '#models/league/league';
import type {
  TeamLeaderMetric,
  PerformancePlayer,
  TeamPerformance as Performance,
} from '#models/league/team-performance';
import { StatTable } from '../player/league-stats.tsx';
import { TeamStatCells, teamStatColumns } from './team-stat-cells.tsx';

export function TeamPerformance({
  teamId,
  identity,
}: {
  teamId: string;
  identity: LeagueTeamSummary;
}) {
  const leagueId = useLeagueId();
  const read = useCallback(
    (signal: AbortSignal) => readTeamPerformance(leagueId, teamId, signal),
    [leagueId, teamId],
  );
  const { result, retry } = usePollingRead(read, 15000, true);
  if (result.status === 'loading') return <LoadingStatus>{copy.loading}</LoadingStatus>;
  if (result.status === 'error') return <ReadError message={copy.failed} retry={retry} />;
  if (!result.value) return <p>{copy.empty}</p>;
  return <PerformanceSections performance={result.value} identity={identity} />;
}

function PerformanceSections({
  performance,
  identity,
}: {
  performance: Performance;
  identity: LeagueTeamSummary;
}) {
  const {
    seasons,
    leaders,
    hittingStreaks,
    reachingStreaks,
    scorelessStreaks,
    qualityStartStreaks,
    farm,
  } = performance;
  const streaks = [
    {
      title: copy.streaks,
      ready: performance.hittingReady,
      pitching: false,
      players: hittingStreaks.map((player) => ({ player, detail: copy.games(player.games) })),
    },
    {
      title: copy.reachingStreaks,
      ready: performance.extraStreaksReady,
      pitching: false,
      players: reachingStreaks.map((player) => ({ player, detail: copy.games(player.games) })),
    },
    {
      title: copy.scorelessStreaks,
      ready: performance.extraStreaksReady,
      pitching: true,
      players: scorelessStreaks.map((player) => ({
        player,
        detail: copy.scorelessInnings(formatInnings(player.outs)),
      })),
    },
    {
      title: copy.qualityStartStreaks,
      ready: performance.extraStreaksReady,
      pitching: true,
      players: qualityStartStreaks.map((player) => ({
        player,
        detail: copy.starts(player.starts),
      })),
    },
  ].filter((group) => group.ready && group.players.length > 0);
  return (
    <div className="league-sections team-performance">
      {(!performance.statsReady || !performance.hittingReady || !performance.extraStreaksReady) && (
        <LoadingStatus>{statsCopy.preparing}</LoadingStatus>
      )}
      <section className="league-panel">
        <h2>{copy.history}</h2>
        {seasons.length ? (
          <StatTable label={copy.history} name={copy.season} columns={teamStatColumns}>
            {seasons.map((season) => (
              <tr key={season.number}>
                <th scope="row">{season.name}</th>
                <TeamStatCells form={season.form} stats={season} />
              </tr>
            ))}
          </StatTable>
        ) : (
          <p>{copy.empty}</p>
        )}
        {seasons.length > 0 && (
          <section>
            <h3>{copy.rankings}</h3>
            <StatTable
              label={copy.rankings}
              name={copy.season}
              columns={teamStatColumns.filter(
                (column) => column !== 'lastTen' && column !== 'streak',
              )}
            >
              {seasons.map((season) => (
                <tr key={season.number}>
                  <th scope="row">{season.name}</th>
                  <TeamStatCells
                    form={season.form}
                    stats={season}
                    ranks={season.ranks}
                    rankingsOnly
                  />
                </tr>
              ))}
            </StatTable>
          </section>
        )}
      </section>
      {performance.statsReady && leaders.length > 0 && (
        <section className="league-panel">
          <h2>{copy.leaders}</h2>
          <div className="league-roster-grid team-performance-grid">
            {leaders.map(({ metric, value, players }) => (
              <article className="league-panel league-roster team-performance-card" key={metric}>
                <div className="team-performance-heading">
                  <h3>{copy.metrics[metric]}</h3>
                  <strong>{leaderValue(metric, value)}</strong>
                </div>
                <ul className="team-performance-players">
                  {players.map((player) => (
                    <li key={player.id}>
                      <PerformancePlayerRow
                        player={player}
                        identity={identity}
                        pitching={metric === 'era' || metric === 'whip' || metric === 'wins'}
                      />
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>
      )}
      {streaks.length > 0 && (
        <div className="league-roster-grid team-performance-streaks">
          {streaks.map((group) => (
            <section className="league-panel league-roster" key={group.title}>
              <h2>{group.title}</h2>
              <table aria-label={group.title}>
                <thead>
                  <tr>
                    <th scope="col">{leagueCopy.player}</th>
                    <th scope="col">{copy.streak}</th>
                  </tr>
                </thead>
                <tbody>
                  {group.players.map(({ player, detail }) => (
                    <tr key={player.id}>
                      <th scope="row">
                        <PerformancePlayerRow
                          player={player}
                          identity={identity}
                          pitching={group.pitching}
                        />
                      </th>
                      <td>{detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      )}
      <TeamTimeline team={identity.id} seasons={seasons} />
      {performance.statsReady && farm && (
        <section className="league-panel">
          <h2>{copy.farm}</h2>
          <p className="team-performance-subtitle">
            {farm.name}
            {farm.seasonName && ` · ${farm.seasonName}`}
          </p>
          {!farm.seasonName ? (
            <p>{copy.farmEmpty}</p>
          ) : (
            <dl className="team-performance-facts">
              <div>
                <dt>{statLabel(leagueCopy.statsColumns.record)}</dt>
                <dd>{leagueCopy.recordLabel(farm.wins, farm.losses)}</dd>
              </div>
              <div>
                <dt>{statLabel(leagueCopy.statsColumns.homeRuns)}</dt>
                <dd>{farm.homeRuns}</dd>
              </div>
              <div>
                <dt>{statLabel(leagueCopy.statsColumns.average)}</dt>
                <dd>{formatRate(farm.average)}</dd>
              </div>
              <div>
                <dt>{statLabel(leagueCopy.statsColumns.ops)}</dt>
                <dd>{formatRate(farm.ops)}</dd>
              </div>
              <div>
                <dt>{statLabel(leagueCopy.statsColumns.era)}</dt>
                <dd>{farm.era?.toFixed(2) ?? '–'}</dd>
              </div>
              <div>
                <dt>{statLabel(leagueCopy.statsColumns.whip)}</dt>
                <dd>{farm.whip?.toFixed(2) ?? '–'}</dd>
              </div>
            </dl>
          )}
        </section>
      )}
    </div>
  );
}

function PerformancePlayerRow({
  player,
  identity,
  pitching,
}: {
  player: PerformancePlayer;
  identity: LeagueTeamSummary;
  pitching: boolean;
}) {
  return (
    <span className="portrait-identity roster-portrait">
      <PlayerThumbnail player={player} identity={identity} />
      <span className="league-roster-identity">
        <span className="league-roster-name">
          <PlayerLink player={player} showNickname={false} />
        </span>
        {pitching ? (
          <PitcherRosterStats stats={player.pitching} />
        ) : (
          <BatterRosterStats stats={player.batting} />
        )}
      </span>
    </span>
  );
}

function leaderValue(metric: TeamLeaderMetric, value: number) {
  if (metric === 'ops') return formatRate(value);
  if (metric === 'era' || metric === 'whip') return value.toFixed(2);
  return value.toLocaleString();
}

function statLabel([short, long]: readonly [string, string]) {
  return <abbr title={long}>{short}</abbr>;
}
