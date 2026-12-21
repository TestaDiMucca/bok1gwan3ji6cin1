import { expect, it } from 'vitest';
import { restingUntil } from './rest-hours.ts';

it('holds constant-play starts during a same-day or overnight UTC rest window', () => {
  const duringDay = Date.UTC(2026, 11, 13, 13, 45);
  expect(restingUntil(duringDay, '13:00', '14:00')).toBe(Date.UTC(2026, 11, 13, 14));

  const overnight = Date.UTC(2026, 11, 14, 2, 15);
  expect(restingUntil(overnight, '22:00', '06:00')).toBe(Date.UTC(2026, 11, 14, 6));
  expect(restingUntil(Date.UTC(2026, 11, 14, 6), '22:00', '06:00')).toBeUndefined();
  expect(restingUntil(duringDay, '12:00', '12:00')).toBeUndefined();
  expect(restingUntil(duringDay, null, null)).toBeUndefined();
});
