const millisecondsPerDay = 86_400_000;
const playoffDays = 4;
const playoffStarts = [13, 18] as const;
const maximumPlayoffSlates = playoffDays * playoffStarts.length;
const realTimeFirstPitchHour = 13;

/** Dates are civil dates at the park. The persisted start is a UTC epoch timestamp. */
export function realTimeStartAt(
  openingDate: string,
  slate: number,
  timeZone: string,
  regularSlates = 162,
): number {
  validateSlate(slate, regularSlates);
  const opening = parseCalendarDate(openingDate);
  const regularIndex = Math.min(slate, regularSlates) - 1;
  const offDays = Math.floor(regularIndex / 6);
  const playoffOffset = slate > regularSlates ? slate - regularSlates + 1 : 0;
  return localHour(
    opening,
    regularIndex + offDays + playoffOffset,
    realTimeFirstPitchHour,
    timeZone,
  );
}

/** Monthly slates share one world time zone, with the last four dates reserved for playoffs. */
export function monthlyStartAt(
  month: string,
  timeZone: string,
  slate: number,
  regularSlates = 162,
): number {
  validateSlate(slate, regularSlates);
  const opening = parseCalendarDate(`${month}-01`);
  const nextMonth = new Date(opening);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const regularDays = (nextMonth.getTime() - opening) / millisecondsPerDay - playoffDays;
  if (regularSlates > regularDays * 7)
    throw new Error('The regular slates do not fit in the reserved monthly dates.');

  if (slate > regularSlates) {
    const index = slate - regularSlates - 1;
    return localHour(
      opening,
      regularDays + Math.floor(index / playoffStarts.length),
      playoffStarts[index % playoffStarts.length],
      timeZone,
    );
  }

  const index = slate - 1;
  const day = Math.floor((index * regularDays) / regularSlates);
  const firstIndex = Math.ceil((day * regularSlates) / regularDays);
  return localHour(opening, day, 10 + 2 * (index - firstIndex), timeZone);
}

/** The first date is off; the last four dates remain reserved for the playoffs. */
export function recurringMonthlyStartAt(
  month: string,
  timeZone: string,
  slate: number,
  regularSlates = 162,
): number {
  validateSlate(slate, regularSlates);
  const opening = parseCalendarDate(`${month}-01`);
  const next = new Date(opening);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const regularDays = (next.getTime() - opening) / millisecondsPerDay - playoffDays - 1;
  if (regularSlates > regularDays * 8)
    throw new Error('The regular slates do not fit in the reserved monthly dates.');
  if (slate > regularSlates) {
    const index = slate - regularSlates - 1;
    return localHour(
      opening,
      1 + regularDays + Math.floor(index / playoffStarts.length),
      playoffStarts[index % playoffStarts.length],
      timeZone,
    );
  }
  const index = slate - 1;
  const day = Math.floor((index * regularDays) / regularSlates);
  const first = Math.ceil((day * regularSlates) / regularDays);
  const last = Math.ceil(((day + 1) * regularSlates) / regularDays);
  return localHour(opening, day + 1, (last - first > 7 ? 8 : 10) + 2 * (index - first), timeZone);
}

/** First seasons start next month; renewals may start in the current month on its off day. */
export function recurringSeasonMonth(
  now: number,
  timeZone: string,
  previousMonth?: string | null,
): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value]),
  );
  const current = `${parts.year}-${parts.month}`;
  const following = (month: string) => {
    const date = new Date(parseCalendarDate(`${month}-01`));
    date.setUTCMonth(date.getUTCMonth() + 1);
    return date.toISOString().slice(0, 7);
  };
  if (!previousMonth) return following(current);
  const next = following(previousMonth);
  const earliest = Number(parts.day) === 1 ? current : following(current);
  return next > earliest ? next : earliest;
}

function validateSlate(slate: number, regularSlates: number): void {
  if (
    !Number.isSafeInteger(regularSlates) ||
    regularSlates < 1 ||
    !Number.isSafeInteger(slate) ||
    slate < 1 ||
    slate > regularSlates + maximumPlayoffSlates
  )
    throw new Error('The slate is outside the season calendar.');
}

function parseCalendarDate(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new Error('Expected a calendar date in YYYY-MM-DD format.');
  const time = Date.parse(date);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date)
    throw new Error(`Invalid calendar date ${date}.`);
  return time;
}

function localHour(opening: number, days: number, hour: number, timeZone: string): number {
  const date = new Date(opening + days * millisecondsPerDay).toISOString().slice(0, 10);
  const wall = Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const first = wall + (wall - formattedTime(formatter, wall));
  const instant = first + (wall - formattedTime(formatter, first));
  if (formattedTime(formatter, instant) !== wall)
    throw new Error(`Local first pitch does not exist on ${date} in ${timeZone}.`);
  return instant;
}

function formattedTime(formatter: Intl.DateTimeFormat, time: number): number {
  const parts = Object.fromEntries(
    formatter.formatToParts(time).map(({ type, value }) => [type, value]),
  );
  return Date.parse(
    `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`,
  );
}
