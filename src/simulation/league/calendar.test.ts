import { describe, expect, it } from 'vitest';
import {
  monthlyStartAt,
  realTimeStartAt,
  recurringMonthlyStartAt,
  recurringIsleSeasonDate,
  recurringSeasonMonth,
  weeklyStartAt,
} from './calendar.ts';

function iso(instant: number): string {
  return new Date(instant).toISOString();
}

describe('real-time calendar', () => {
  it('uses identical local first-pitch hours across venue zones and DST changes', () => {
    expect(iso(realTimeStartAt('2026-03-07', 1, 'America/Los_Angeles'))).toBe(
      '2026-03-07T21:00:00.000Z',
    );
    expect(iso(realTimeStartAt('2026-03-07', 2, 'America/Los_Angeles'))).toBe(
      '2026-03-08T20:00:00.000Z',
    );
    expect(iso(realTimeStartAt('2026-03-07', 2, 'America/New_York'))).toBe(
      '2026-03-08T17:00:00.000Z',
    );
    expect(iso(realTimeStartAt('2026-03-07', 2, 'America/St_Johns'))).toBe(
      '2026-03-08T15:30:00.000Z',
    );
  });

  it('schedules a travel day after two three-game series and before the postseason', () => {
    const start = (slate: number) => iso(realTimeStartAt('2026-04-01', slate, 'UTC', 12));
    expect([1, 3, 4, 6, 7, 12, 13].map((slate) => start(slate).slice(0, 10))).toEqual([
      '2026-04-01',
      '2026-04-03',
      '2026-04-04',
      '2026-04-06',
      '2026-04-08',
      '2026-04-13',
      '2026-04-15',
    ]);
  });
});

describe('monthly calendar', () => {
  it('slots all 162 regular slates before the final four dates of a February calendar', () => {
    const starts = Array.from({ length: 162 }, (_, index) =>
      monthlyStartAt('2027-02', 'UTC', index + 1),
    );
    expect(starts).toEqual([...new Set(starts)].sort((a, b) => a - b));
    expect(iso(starts[0])).toBe('2027-02-01T10:00:00.000Z');
    expect(iso(starts[161]).slice(0, 10)).toBe('2027-02-24');
    expect(iso(monthlyStartAt('2027-02', 'UTC', 163))).toBe('2027-02-25T13:00:00.000Z');
    expect(iso(monthlyStartAt('2027-02', 'UTC', 170))).toBe('2027-02-28T18:00:00.000Z');
  });

  it('honors the world zone when playback is scheduled in a leap month or after a time change', () => {
    expect(iso(monthlyStartAt('2028-02', 'America/Los_Angeles', 170))).toBe(
      '2028-03-01T02:00:00.000Z',
    );
    expect(iso(monthlyStartAt('2026-03', 'America/New_York', 1))).toBe('2026-03-01T15:00:00.000Z');
    expect(iso(monthlyStartAt('2026-03', 'America/New_York', 163))).toBe(
      '2026-03-28T17:00:00.000Z',
    );
    expect(iso(monthlyStartAt('2027-02', 'UTC', 7, 6))).toBe('2027-02-25T13:00:00.000Z');
  });

  it('rejects malformed calendars, invalid time zones, and slates beyond the retained window', () => {
    expect(() => realTimeStartAt('2027-02-29', 1, 'UTC')).toThrow('Invalid calendar date');
    expect(() => realTimeStartAt('2027-12-01', 1, 'America/Unknown')).toThrow(RangeError);
    expect(() => monthlyStartAt('2027-2', 'UTC', 1)).toThrow('calendar date');
    expect(() => monthlyStartAt('2027-02', 'UTC', 171)).toThrow('outside the season calendar');
    expect(() => monthlyStartAt('2027-02', 'UTC', 1, 200)).toThrow('do not fit');
  });
});

describe('recurring monthly calendar', () => {
  it.each(['2027-02', '2028-02', '2027-04', '2027-01'])(
    'keeps day one free and schedules every round in %s',
    (month) => {
      const starts = Array.from({ length: 162 }, (_, index) =>
        recurringMonthlyStartAt(month, 'UTC', index + 1),
      );
      expect(starts).toEqual([...new Set(starts)].sort((a, b) => a - b));
      expect(new Date(starts[0]).toISOString().slice(0, 10)).toBe(`${month}-02`);
      const next = new Date(`${month}-01T00:00:00Z`);
      next.setUTCMonth(next.getUTCMonth() + 1);
      const finalRegular = new Date(next.getTime() - 5 * 86_400_000).toISOString().slice(0, 10);
      expect(new Date(starts.at(-1)!).toISOString().slice(0, 10)).toBe(finalRegular);
      const firstPlayoff = recurringMonthlyStartAt(month, 'UTC', 163);
      expect(firstPlayoff).toBeGreaterThan(starts.at(-1)!);
    },
  );
  it('chooses local calendar months and supports year rollover and a day-one renewal', () => {
    expect(recurringSeasonMonth(Date.parse('2026-12-12T00:00:00Z'), 'UTC')).toBe('2027-01');
    expect(recurringSeasonMonth(Date.parse('2027-02-01T09:00:00Z'), 'UTC', '2027-01')).toBe(
      '2027-02',
    );
    expect(recurringSeasonMonth(Date.parse('2027-02-02T09:00:00Z'), 'UTC', '2027-01')).toBe(
      '2027-03',
    );
    expect(recurringSeasonMonth(Date.parse('2027-02-01T02:00:00Z'), 'America/Los_Angeles')).toBe(
      '2027-02',
    );
  });

  it('fits a 203-slate five-club Full season into a February calendar', () => {
    const starts = Array.from({ length: 203 }, (_, index) =>
      recurringMonthlyStartAt('2027-02', 'UTC', index + 1, 203, 9),
    );
    expect(starts).toEqual([...new Set(starts)].sort((a, b) => a - b));
    expect(iso(starts.at(-1)!).slice(0, 10)).toBe('2027-02-24');
  });
});

describe('weekly Isle calendar', () => {
  it('places 40- and 50-slate regular seasons and compact playoffs in one week', () => {
    for (const regularSlates of [40, 50]) {
      const starts = Array.from({ length: regularSlates }, (_, index) =>
        weeklyStartAt('2027-02-01', index + 1, 'UTC', regularSlates),
      );
      expect(starts).toEqual([...new Set(starts)].sort((a, b) => a - b));
      expect(iso(starts[0])).toBe('2027-02-01T02:00:00.000Z');
      expect(iso(starts.at(-1)!).slice(0, 10)).toBe('2027-02-05');
      expect(weeklyStartAt('2027-02-01', regularSlates + 1, 'UTC', regularSlates)).toBe(
        Date.parse('2027-02-06T10:00:00.000Z'),
      );
      expect(iso(weeklyStartAt('2027-02-01', regularSlates + 8, 'UTC', regularSlates))).toBe(
        '2027-02-07T22:00:00.000Z',
      );
    }
  });

  it('starts on the next weekly window when renewal is late', () => {
    expect(recurringIsleSeasonDate(Date.parse('2027-01-15T12:00:00Z'), 'UTC')).toBe('2027-02-01');
    expect(recurringIsleSeasonDate(Date.parse('2027-02-08T03:00:00Z'), 'UTC', '2027-02-01')).toBe(
      '2027-02-15',
    );
  });
});

it('keeps recurring rounds on local dates through daylight-saving changes', () => {
  const zone = 'America/New_York';
  const localDate = (time: number) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(time);
  const starts = Array.from({ length: 162 }, (_, index) =>
    recurringMonthlyStartAt('2027-03', zone, index + 1),
  );
  expect(localDate(starts[0])).toBe('2027-03-02');
  expect(localDate(starts.at(-1)!)).toBe('2027-03-27');
  expect(localDate(recurringMonthlyStartAt('2027-03', zone, 163))).toBe('2027-03-28');
  expect(starts).toEqual([...new Set(starts)].sort((a, b) => a - b));
});
