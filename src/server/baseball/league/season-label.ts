import { seasonAdjectives, seasonPlaces } from '#data/generation/season-names';
import { pick, randomFor } from '#helpers/generation/selection';
import type { SchedulingMode } from '#models/league/league';
import type { SeasonLabel } from '#models/league/league';

interface SeasonNaming {
  readonly id: string;
  readonly number: number;
  readonly seed: number;
  readonly mode?: SchedulingMode;
  readonly openingDate?: string | null;
  readonly displayName?: string | null;
  readonly abbreviation?: string | null;
}

const monthNames = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function seasonYearAndMonth(
  mode: Exclude<SchedulingMode, 'constant'>,
  openingDate: string | null | undefined,
) {
  const match =
    mode === 'monthly'
      ? /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(openingDate ?? '')
      : /^(\d{4})-(\d{2})-\d{2}$/.exec(openingDate ?? '');
  const month = match ? Number(match[2]) : 0;
  if (!match || month < 1 || month > 12)
    throw new Error(`Invalid ${mode} season opening date: ${openingDate ?? 'missing'}.`);
  return { year: match[1], month };
}

export function generateSeasonName(
  id: string,
  seed: number,
  mode: SchedulingMode = 'constant',
  openingDate?: string | null,
) {
  if (mode === 'monthly') {
    const { year, month } = seasonYearAndMonth(mode, openingDate);
    const yearSuffix = year.slice(-2);
    const monthName = monthNames[month - 1];
    return {
      name: `${monthName} '${yearSuffix} Season`,
      abbreviation: `${monthName.toUpperCase()}${yearSuffix}`,
    };
  }
  if (mode === 'real-time') {
    const { year } = seasonYearAndMonth(mode, openingDate);
    return { name: `${year} season`, abbreviation: year };
  }
  const random = randomFor(seed, `${id}/season-name`);
  const adjective = pick(seasonAdjectives, random);
  const place = pick(seasonPlaces, random);
  return { name: `${adjective} ${place} Series`, abbreviation: `${adjective[0]}${place[0]}S` };
}

export function seasonLabel({
  id,
  seed,
  number,
  mode,
  openingDate,
  displayName,
  abbreviation,
}: SeasonNaming): SeasonLabel {
  if (displayName && abbreviation) return { number, name: displayName, abbreviation };
  return { number, ...generateSeasonName(id, seed, mode, openingDate) };
}
