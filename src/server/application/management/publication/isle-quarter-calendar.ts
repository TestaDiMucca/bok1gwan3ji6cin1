import type { PublicationPeriod, DatedMode } from '#models/season-publication';
import type { SeasonDraft } from '#models/management';
import {
  followingPeriod,
  periodAt,
  requestedOpeningDate,
  resolvePublicationDate,
} from '#helpers/calendar/publication-period';
import { recurringIsleSeasonDate } from '#simulation/league/calendar';

export function requestedCalendarOpeningDate(
  draft: Pick<SeasonDraft, 'mode' | 'preset' | 'openingDate'>,
  period: PublicationPeriod,
  now: number,
  timeZone: string,
): string {
  if (draft.mode === 'constant')
    throw new Error('A dated calendar is required for a publication period.');
  const requested = requestedOpeningDate(draft.mode, period, now, timeZone, draft.openingDate);
  if (draft.mode !== 'monthly' || draft.preset !== 'quarter') return requested;
  return weeklyDateAtOrAfter(`${requested}-01`, now, timeZone);
}

export function resolveCalendarOpeningDate(
  mode: DatedMode,
  period: PublicationPeriod,
  requested: string,
  now: number,
  timeZone: string,
  previousDates: readonly string[],
) {
  if (mode !== 'monthly' || !/^\d{4}-\d{2}-\d{2}$/.test(requested))
    return resolvePublicationDate(mode, period, requested, now, timeZone, previousDates);

  const currentMonth = periodAt('monthly', now, timeZone);
  let selectedMonth = requested.slice(0, 7);
  if (selectedMonth < currentMonth || (period === 'next' && selectedMonth === currentMonth))
    selectedMonth = followingPeriod('monthly', currentMonth);

  let earliestDate = selectedMonth === requested.slice(0, 7) ? requested : `${selectedMonth}-01`;
  for (const previousDate of previousDates) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(previousDate)) {
      earliestDate = laterDate(earliestDate, addCalendarDays(previousDate, 7));
    } else if (/^\d{4}-\d{2}$/.test(previousDate)) {
      const followingMonth = `${followingPeriod('monthly', previousDate)}-01`;
      earliestDate = laterDate(earliestDate, followingMonth);
    }
  }

  const openingDate = weeklyDateAtOrAfter(earliestDate, now, timeZone);
  return {
    openingDate,
    catchUp:
      period === 'current' && openingDate === requested && openingDate.slice(0, 7) === currentMonth,
  };
}

function weeklyDateAtOrAfter(date: string, now: number, timeZone: string) {
  return recurringIsleSeasonDate(now, timeZone, addCalendarDays(date, -7));
}

function addCalendarDays(date: string, days: number) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function laterDate(first: string, second: string) {
  return first > second ? first : second;
}
