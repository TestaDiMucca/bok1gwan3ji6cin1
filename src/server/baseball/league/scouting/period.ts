import type { SchedulingMode } from '#models/league/league';

export interface ScoutingGame {
  readonly id: string;
  readonly scheduledAt: number | null;
  readonly completedAt: number | null;
  readonly countsStats: number | null;
}

export function scheduledDay(instant: number, timeZone: string): string {
  return dayWithFormatter(instant, dayFormatter(timeZone));
}
function dayFormatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}
function dayWithFormatter(instant: number, formatter: Intl.DateTimeFormat): string {
  const parts = formatter.formatToParts(instant);
  const part = (name: string) => parts.find(({ type }) => type === name)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function scoutingPeriod(
  games: readonly ScoutingGame[],
  gameId: string,
  mode: SchedulingMode,
  timeZone: string,
): { key: string; games: number; day?: string; updatedAt: number } | undefined {
  const completed = games.filter(({ completedAt }) => completedAt !== null);
  const count = completed.filter(({ countsStats }) => countsStats === 1).length;
  if (!completed.some(({ id }) => id === gameId)) return undefined;
  const updatedAt = Math.max(...completed.map(({ completedAt }) => completedAt!));
  if (mode === 'constant') {
    if (count === 0 || (count % 30 !== 0 && completed.length !== games.length)) return undefined;
    return { key: `games:${count}`, games: count, updatedAt };
  }
  const game = games.find(({ id }) => id === gameId)!;
  if (game.scheduledAt === null) return undefined;
  const formatter = dayFormatter(timeZone);
  const day = dayWithFormatter(game.scheduledAt, formatter);
  const daily = games.filter(
    ({ scheduledAt }) => scheduledAt !== null && dayWithFormatter(scheduledAt, formatter) === day,
  );
  if (daily.some(({ completedAt }) => completedAt === null)) return undefined;
  return { key: `day:${day}`, day, games: count, updatedAt };
}
