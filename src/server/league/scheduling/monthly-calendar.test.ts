import { expect, it } from 'vitest';
import { monthlyStartAt, recurringMonthlyStartAt } from '#simulation/league/calendar';
import { calendarGameStart, worldCalendarOptions } from '#server/league/season-publication';
import { openLeagueDatabase } from '#server/storage/database';
import { initializeLeague, readSeason } from '#server/league/repository';
import type { StoredSeason } from '#server/league/repository';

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
