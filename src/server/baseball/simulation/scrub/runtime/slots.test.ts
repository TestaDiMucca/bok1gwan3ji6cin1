import { expect, it } from 'vitest';
import { latestSlot, nextSlot, slotAt } from './slots.ts';
import type { ScrubSettings } from '#models/scrub';
const settings: ScrubSettings = {
  revision: 0,
  pitchMs: null,
  enabled: true,
  time: '18:00',
  timeZone: 'America/Los_Angeles',
  effectiveFrom: Date.parse('2026-01-01Z'),
};
it('uses the first repeated time and first valid time after a DST gap', () => {
  expect(slotAt('2026-11-01', '01:30', settings.timeZone)).toBe(Date.parse('2026-11-01T08:30Z'));
  expect(slotAt('2026-03-08', '02:30', settings.timeZone)).toBe(Date.parse('2026-03-08T10:00Z'));
  expect(slotAt('2026-03-08', '18:00', settings.timeZone)).toBe(Date.parse('2026-03-09T01:00Z'));
});
it('keeps only the latest due slot and respects cutoffs, disabled state and consumed dates', () => {
  const now = Date.parse('2026-12-08T04:00Z'); // December 7 at 20:00 host time.
  expect(latestSlot(settings, now)?.date).toBe('2026-12-07');
  expect(latestSlot({ ...settings, lastDate: '2026-12-07' }, now)).toBeUndefined();
  expect(latestSlot({ ...settings, effectiveFrom: now }, now)).toBeUndefined();
  expect(nextSlot({ ...settings, effectiveFrom: now }, now)).toBe(Date.parse('2026-12-09T02:00Z'));
  expect(latestSlot({ ...settings, enabled: false }, now)).toBeUndefined();
  expect(
    latestSlot({ ...settings, effectiveFrom: Date.parse('2026-12-08T02:00Z') }, now),
  ).toBeUndefined();
  expect(latestSlot(settings, Date.parse('2026-12-07T20:00Z'))?.date).toBe('2026-12-06');
});
