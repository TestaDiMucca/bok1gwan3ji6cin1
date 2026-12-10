import type { DatedMode, PublicationPeriod } from '#models/season-publication';

export function periodAt(mode: DatedMode, instant: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return mode === 'monthly' ? `${parts.year}-${parts.month}` : parts.year;
}
export function followingPeriod(mode: DatedMode, period: string) {
  if (mode === 'real-time') return String(Number(period) + 1);
  const date = new Date(`${period}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7);
}
export function requestedOpeningDate(
  mode: DatedMode,
  period: PublicationPeriod,
  now: number,
  timeZone: string,
  anchor = '',
) {
  const current = periodAt(mode, now, timeZone),
    selected = period === 'next' ? followingPeriod(mode, current) : current;
  return openingFor(mode, selected, anchor);
}
function openingFor(mode: DatedMode, period: string, anchor: string) {
  if (mode === 'monthly') return period;
  const result = `${period}-${/^\d{4}-\d{2}-\d{2}$/.test(anchor) ? anchor.slice(5) : '01-01'}`;
  const date = new Date(`${result}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== result)
    throw new Error('Choose an opening date valid in the selected year.');
  return result;
}
/** A delayed future request never starts a past calendar without new catch-up consent. */
export function resolvePublicationDate(
  mode: DatedMode,
  period: PublicationPeriod,
  requestedDate: string,
  now: number,
  timeZone: string,
  previousDates: readonly string[],
) {
  const width = mode === 'monthly' ? 7 : 4,
    current = periodAt(mode, now, timeZone);
  let selected = requestedDate.slice(0, width);
  if (selected < current || (period === 'next' && selected === current))
    selected = followingPeriod(mode, current);
  const previous = previousDates
    .map((date) => date.slice(0, width))
    .sort()
    .at(-1);
  if (previous && selected <= previous) selected = followingPeriod(mode, previous);
  const openingDate = openingFor(mode, selected, requestedDate);
  return {
    openingDate,
    catchUp: period === 'current' && openingDate === requestedDate && selected === current,
  };
}
