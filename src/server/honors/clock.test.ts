import { expect, it } from 'vitest';
import { nextHonorBoundary } from './clock.ts';

it('uses the next local January or July midnight across time zones and daylight saving', () => {
  expect(nextHonorBoundary(Date.parse('2026-06-30T23:00:00Z'), 'America/New_York')).toBe(
    Date.parse('2026-07-01T04:00:00Z'),
  );
  expect(nextHonorBoundary(Date.parse('2026-07-01T04:00:00Z'), 'America/New_York')).toBe(
    Date.parse('2027-01-01T05:00:00Z'),
  );
  expect(nextHonorBoundary(Date.parse('2026-12-31T16:00:00Z'), 'Asia/Tokyo')).toBe(
    Date.parse('2027-06-30T15:00:00Z'),
  );
});
