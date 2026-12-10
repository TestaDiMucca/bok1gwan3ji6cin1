import { expect, it } from 'vitest';
import { requestedOpeningDate, resolvePublicationDate } from './publication-period.ts';

it('offers this month or the next month in the world zone across year boundaries', () => {
  const now = Date.parse('2027-01-01T02:00:00Z');
  expect(requestedOpeningDate('monthly', 'current', now, 'America/Los_Angeles')).toBe('2026-12');
  expect(requestedOpeningDate('monthly', 'next', now, 'America/Los_Angeles')).toBe('2027-01');
  expect(requestedOpeningDate('monthly', 'current', now, 'Asia/Hong_Kong')).toBe('2027-01');
});
it('keeps the real-time opener month and day while selecting this year or next year', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  expect(requestedOpeningDate('real-time', 'current', now, 'UTC', '2027-04-15')).toBe('2026-04-15');
  expect(requestedOpeningDate('real-time', 'next', now, 'UTC', '2027-04-15')).toBe('2027-04-15');
  expect(requestedOpeningDate('real-time', 'next', now, 'UTC')).toBe('2027-01-01');
  expect(() => requestedOpeningDate('real-time', 'next', now, 'UTC', '2024-02-29')).toThrow(
    'valid',
  );
});
it('moves delayed calendars forward without reusing a played period or granting new catch-up consent', () => {
  const now = Date.parse('2027-02-15T12:00:00Z');
  expect(resolvePublicationDate('monthly', 'next', '2027-01', now, 'UTC', ['2027-01'])).toEqual({
    openingDate: '2027-03',
    catchUp: false,
  });
  expect(resolvePublicationDate('monthly', 'current', '2027-02', now, 'UTC', [])).toEqual({
    openingDate: '2027-02',
    catchUp: true,
  });
  expect(resolvePublicationDate('monthly', 'current', '2027-02', now, 'UTC', ['2027-02'])).toEqual({
    openingDate: '2027-03',
    catchUp: false,
  });
  expect(
    resolvePublicationDate('real-time', 'current', '2026-04-15', now, 'UTC', ['2026-04-15']),
  ).toEqual({ openingDate: '2028-04-15', catchUp: false });
});
