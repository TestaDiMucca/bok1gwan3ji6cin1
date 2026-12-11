import { useMemo, useState } from 'react';
import { DayPicker, type DayProps } from 'react-day-picker';
import { Link } from 'react-router';
import { IdentityMark } from '#components/portraits/appearance';
import { leaguePath } from '#api/league-path';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueId } from '#hooks/use-league-scope';
import { LeagueStatus } from '#components/league/league-labels';
import type { LeagueScheduledGame, LeagueScheduleCalendar } from '#models/league/league';
import { clockTime, groupGamesByDay, initialMonth, localDayKey } from './calendar-days.ts';
import 'react-day-picker/style.css';
import '#styles/league/schedule-calendar.css';

export function ScheduleCalendar({
  data,
  timeZone,
}: {
  data: LeagueScheduleCalendar;
  timeZone: string;
}) {
  const days = useMemo(() => groupGamesByDay(data.games, timeZone), [data.games, timeZone]);
  const [month, setMonth] = useState(() => initialMonth(data.games, timeZone));
  const Day = useMemo(
    () =>
      function CalendarDay(props: DayProps) {
        const { day, modifiers, children, ...cell } = props;
        void modifiers;
        void children;
        const games = days.get(localDayKey(day.date)) ?? [];
        return (
          <td {...cell}>
            <div className="schedule-calendar-cell-content">
              <span className="schedule-calendar-date">{day.date.getDate()}</span>
              {games.length > 0 && (
                <ul className="schedule-calendar-games">
                  {games.map((game) => (
                    <CalendarGame key={game.id} game={game} timeZone={timeZone} />
                  ))}
                </ul>
              )}
            </div>
          </td>
        );
      },
    [days, timeZone],
  );
  return (
    <div className="schedule-calendar">
      <DayPicker
        month={month}
        onMonthChange={setMonth}
        weekStartsOn={0}
        showOutsideDays={false}
        components={{ Day }}
        labels={{ labelGrid: () => copy.scheduleCalendar }}
      />
      <button
        type="button"
        className="ui-control"
        onClick={() => setMonth(initialMonth(data.games, timeZone))}
      >
        {copy.calendarToday}
      </button>
    </div>
  );
}

function CalendarGame({ game, timeZone }: { game: LeagueScheduledGame; timeZone: string }) {
  const leagueId = useLeagueId();
  const time = clockTime(game.scheduledAt ?? 0, timeZone);
  const score =
    game.status?.state === 'final'
      ? `${game.status.away.runs}-${game.status.home.runs}`
      : undefined;
  const status =
    game.status?.state === 'final'
      ? `${copy.progress.final} · ${score}`
      : game.status?.state === 'live'
        ? copy.progress.live
        : game.status?.state === 'warming'
          ? copy.progress.warming
          : time;
  return (
    <li>
      <Link
        to={leaguePath(leagueId, `/games/${encodeURIComponent(game.id)}`)}
        aria-label={copy.openGame(status, game.away.name, game.home.name)}
      >
        <time>{time}</time>
        <IdentityMark kind="club" identity={game.away} />
        {score ? (
          <span className="schedule-calendar-final-score">{score}</span>
        ) : game.status?.state === 'live' || game.status?.state === 'warming' ? (
          <LeagueStatus state={game.status.state} />
        ) : (
          <span aria-hidden="true">@</span>
        )}
        <IdentityMark kind="club" identity={game.home} />
      </Link>
    </li>
  );
}
