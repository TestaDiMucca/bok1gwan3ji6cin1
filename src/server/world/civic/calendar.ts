import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';

// Civic figures spend this many days at each stop before choosing a destination.
export const civicVisitDays = 7;

export function civicDay(now: number, timeZone = hostTimeZone()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = (key: string) => parts.find(({ type }) => type === key)?.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function afterDays(day: string, count: number) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
