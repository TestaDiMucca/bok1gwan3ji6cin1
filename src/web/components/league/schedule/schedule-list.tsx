import { Link } from 'react-router';
import { leaguePath } from '#api/league-path';
import { PitcherDecisions, TeamLink } from '#components/league/league-schedule';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueScheduleList } from '#models/league/league';
import '#styles/league/schedule-list.css';

export function ScheduleList({
  data,
  paused = false,
}: {
  data: LeagueScheduleList;
  paused?: boolean;
}) {
  const leagueId = useLeagueId();
  return (
    <div className="league-panel schedule-list" aria-label={copy.scheduleList}>
      {data.slates.map((slate) => (
        <section
          key={slate.number}
          className="schedule-list-slate"
          data-current={slate.number === data.currentSlate}
          aria-labelledby={`list-slate-${slate.number}`}
        >
          <h3 id={`list-slate-${slate.number}`}>
            {copy.slateOf('constant', slate.number, slate.totalSlates)}
            {slate.number === data.currentSlate && (
              <span className="schedule-list-current"> · {copy.scheduleViews.current}</span>
            )}
          </h3>
          <ul className="league-list schedule-list-games">
            {slate.games.map((game) => (
              <li key={game.id} className="schedule-list-game">
                <span className="schedule-list-matchup">
                  {game.status?.state === 'final' &&
                  game.status.away.runs > game.status.home.runs ? (
                    <strong>
                      <TeamLink team={game.away} interleague={game.interleague} />
                    </strong>
                  ) : (
                    <TeamLink team={game.away} interleague={game.interleague} />
                  )}
                  <span aria-hidden="true">@</span>
                  {game.status?.state === 'final' &&
                  game.status.home.runs > game.status.away.runs ? (
                    <strong>
                      <TeamLink team={game.home} interleague={game.interleague} />
                    </strong>
                  ) : (
                    <TeamLink team={game.home} interleague={game.interleague} />
                  )}
                </span>
                <Link to={leaguePath(leagueId, `/games/${encodeURIComponent(game.id)}`)}>
                  {game.status?.state === 'live'
                    ? `${copy.progress[paused ? 'paused' : 'live']} · ${copy.inning(game.status.batting, game.status.inning)}`
                    : copy.progress[game.status?.state ?? 'scheduled']}
                  {game.status && ` · ${game.status.away.runs}–${game.status.home.runs}`}
                </Link>
                <PitcherDecisions game={game} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
