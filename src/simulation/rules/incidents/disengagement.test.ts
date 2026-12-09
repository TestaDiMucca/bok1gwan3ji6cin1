import { expect, it } from 'vitest';
import {
  beginDisengagementCount,
  recordDisengagement,
  resetDisengagements,
} from './disengagement.ts';

it('calls a balk for an unsuccessful third disengagement, but permits an out', () => {
  const start = beginDisengagementCount();
  const attempt = (state: typeof start, outRecorded = false) =>
    recordDisengagement(state, { runnersPresent: true, outRecorded, limit: 2 });
  const first = attempt(start),
    second = attempt(first.state),
    third = attempt(second.state);
  expect([first.balk, second.balk, third.balk]).toEqual([false, false, true]);
  expect(attempt(second.state, true).balk).toBe(false);
  expect(attempt(resetDisengagements(second.state)).state.count).toBe(1);
});

it('does not count an empty-base step-off and preserves an unlimited legacy rule', () => {
  const state = { count: 3 };
  expect(
    recordDisengagement(state, { runnersPresent: false, outRecorded: false, limit: 2 }),
  ).toEqual({ state, balk: false });
  expect(
    recordDisengagement(state, { runnersPresent: true, outRecorded: false, limit: null }),
  ).toEqual({ state: { ...state, count: 4 }, balk: false });
});
