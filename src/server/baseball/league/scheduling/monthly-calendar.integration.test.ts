import { expect, it } from 'vitest';
import { monthlyStartAt, recurringMonthlyStartAt } from '#simulation/league/calendar';
import { calendarGameStart, worldCalendarOptions } from '#server/baseball/league/season-publication';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, initializeInterleague, readSeason } from '#server/baseball/league/repository';
import type { StoredSeason } from '#server/baseball/league/repository';

it('keeps legacy postseason times while using the new calendar for new seasons', () => {
  const season = {
    id: 'league-1',
    mode: 'monthly',
    openingDate: '2027-02',
    calendarTimeZone: 'UTC',
    rules: '{}',
  } as StoredSeason;
  expect(calendarGameStart(season, 1, 'UTC', 162)).toBe(monthlyStartAt('2027-02', 'UTC', 1));
  expect(calendarGameStart(season, 163, 'UTC', 162)).toBe(monthlyStartAt('2027-02', 'UTC', 163));
  const recurring = { ...season, rules: JSON.stringify({ monthlyCalendar: 'recurring-v1' }) };
  expect(calendarGameStart(recurring, 1, 'UTC', 162)).toBe(
    recurringMonthlyStartAt('2027-02', 'UTC', 1),
  );
  expect(calendarGameStart(recurring, 163, 'UTC', 162)).toBe(
    recurringMonthlyStartAt('2027-02', 'UTC', 163),
  );
});

it('seeds a recurring monthly league without a month argument', () => {
  const options = worldCalendarOptions(
    { seed: 12, preset: 'short', mode: 'monthly', calendarTimeZone: 'UTC' },
    Date.parse('2027-01-15T12:00:00Z'),
  );
  expect(options).toMatchObject({ openingDate: '2027-02', monthlyCalendar: 'recurring-v1' });
  using db = openLeagueDatabase();
  initializeLeague(db, options);
  const season = readSeason(db)!;
  expect(JSON.parse(season.rules).monthlyCalendar).toBe('recurring-v1');
  expect(season.openingDate).toBe('2027-02');
  expect(
    db
      .prepare('SELECT min(scheduled_at) AS n FROM scheduled_games WHERE season_id=?')
      .get(season.id)?.n,
  ).toBe(recurringMonthlyStartAt('2027-02', 'UTC', 1, 6));
});

it('staggered monthly starts cycle within each two-hour round window', () => {
  const season = {
    id: 'league-1',
    mode: 'monthly',
    openingDate: '2027-02',
    calendarTimeZone: 'UTC',
    rules: JSON.stringify({ monthlyCalendar: 'recurring-v1' }),
  } as StoredSeason;
  const base = recurringMonthlyStartAt('2027-02', 'UTC', 1, 162);
  expect([1, 2, 3, 4, 5].map((slot) => calendarGameStart(season, 1, 'UTC', 162, slot))).toEqual(
    [0, 30, 60, 90, 0].map((minutes) => base + minutes * 60_000),
  );
  expect(calendarGameStart(season, 1, 'UTC', 162, 4)!).toBeLessThan(
    recurringMonthlyStartAt('2027-02', 'UTC', 2, 162),
  );
});

it('uses noon through evening at each real-time home venue through daylight saving', () => {
  const season = {
    id: 'league-1',
    mode: 'real-time',
    openingDate: '2026-03-07',
    rules: '{}',
  } as StoredSeason;
  const times = (zone: string) =>
    [1, 2, 3, 4, 5].map((slot) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(calendarGameStart(season, 2, zone, 162, slot)!),
    );
  expect(times('America/Los_Angeles')).toEqual(['12:00', '14:00', '16:00', '18:00', '12:00']);
  expect(times('America/New_York')).toEqual(['12:00', '14:00', '16:00', '18:00', '12:00']);
  expect(() => calendarGameStart(season, 1, 'UTC', 162, 0)).toThrow('Invalid game slot');
});

it('persists staggered starts for paired league games using the hosting league slot', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, {
    seed: 21,
    preset: 'full',
    mode: 'monthly',
    openingDate: '2027-01',
    calendarTimeZone: 'UTC',
  });
  const rows = db
    .prepare(
      'SELECT season_id, slate, slot, scheduled_at, home_time_zone FROM scheduled_games WHERE slate IN (1,2) ORDER BY slate,season_id,slot',
    )
    .all();
  expect(rows.length).toBeGreaterThan(10);
  for (const row of rows) {
    const season = db
      .prepare('SELECT league_id FROM seasons WHERE id=?')
      .get(String(row.season_id))!;
    const stored = readSeason(db, String(season.league_id))!;
    expect(row.scheduled_at).toBe(
      calendarGameStart(
        stored,
        Number(row.slate),
        String(row.home_time_zone),
        162,
        Number(row.slot),
      ),
    );
  }
  const first = rows.filter((row) => row.slate === 1 && row.season_id === 'continental-1');
  expect(new Set(first.map((row) => row.scheduled_at)).size).toBeGreaterThan(1);
});
