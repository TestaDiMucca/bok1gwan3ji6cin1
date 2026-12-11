import type { LeagueScheduledGame } from '#models/league/league';

export function dayKey(instant: number | Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
  return parts;
}

export function localDayKey(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function clockTime(instant: number, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
}

/** Groups games by calendar day in the given time zone, ordered by start time within each day. */
export function groupGamesByDay(games: readonly LeagueScheduledGame[], timeZone: string) {
  const days = new Map<string, LeagueScheduledGame[]>();
  for (const game of games) {
    if (game.scheduledAt === undefined) continue;
    const key = dayKey(game.scheduledAt, timeZone);
    days.set(key, [...(days.get(key) ?? []), game]);
  }
  for (const list of days.values())
    list.sort((a, b) => (a.scheduledAt ?? 0) - (b.scheduledAt ?? 0));
  return days;
}

/** Month shown first: the first unfinished game, else the last game. */
export function initialMonth(games: readonly LeagueScheduledGame[], timeZone: string) {
  const timed = games.filter((game) => game.scheduledAt !== undefined);
  const target = timed.find((game) => game.status?.state !== 'final') ?? timed.at(-1);
  if (!target?.scheduledAt) return new Date();
  const [year, month] = dayKey(target.scheduledAt, timeZone).split('-').map(Number);
  return new Date(year, month - 1, 1);
}
