import { expect, it } from 'vitest';
import {
  pitcherResponsibilityAfterPlay,
  replaceResponsibleRunner,
  retireResponsibleRunner,
} from './pitcher-responsibility.ts';

it('preserves predecessor ownership in scoring order when an inherited runner is forced out', () => {
  const inherited = new Map([
    ['Abel', 'Peter'],
    ['Baker', 'Roger'],
    ['Charlie', 'Roger'],
  ]);
  const force = pitcherResponsibilityAfterPlay(inherited, {
    pitcherId: 'Roger',
    batterId: 'Daniel',
    outcome: 'fieldersChoice',
    basesBefore: ['Charlie', 'Baker', 'Abel'],
    basesAfter: ['Daniel', 'Charlie', 'Baker'],
    scoredPlayerIds: [],
    actions: [{ type: 'out', playerId: 'Abel', base: 4, kind: 'force' }],
  });
  expect(force.onBase.get('Baker')).toBe('Peter');
  expect(force.onBase.get('Charlie')).toBe('Roger');
  expect(force.onBase.get('Daniel')).toBe('Roger');
  expect(inherited.get('Baker')).toBe('Roger');
  const hit = pitcherResponsibilityAfterPlay(force.onBase, {
    pitcherId: 'Roger',
    batterId: 'Edward',
    outcome: 'single',
    basesBefore: ['Daniel', 'Charlie', 'Baker'],
    basesAfter: ['Edward', 'Daniel', null],
    scoredPlayerIds: ['Baker', 'Charlie'],
  });
  expect([...hit.scored]).toEqual([
    ['Baker', 'Peter'],
    ['Charlie', 'Roger'],
  ]);
});

it('drops the individual charge on a hit-and-tag or runner-only out and preserves it on a pinch runner', () => {
  const original = new Map([['Abel', 'Peter']]);
  const replaced = replaceResponsibleRunner(original, 'Abel', 'Pinch');
  expect([...replaced]).toEqual([['Pinch', 'Peter']]);
  const tagged = pitcherResponsibilityAfterPlay(replaced, {
    pitcherId: 'Roger',
    batterId: 'Baker',
    outcome: 'single',
    basesBefore: [null, 'Pinch', null],
    basesAfter: ['Baker', null, null],
    scoredPlayerIds: [],
    actions: [{ type: 'out', playerId: 'Pinch', base: 3, kind: 'tag' }],
  });
  expect([...tagged.onBase]).toEqual([['Baker', 'Roger']]);
  expect([...retireResponsibleRunner(replaced, 'Pinch')]).toEqual([]);
  expect([...replaced]).toEqual([['Pinch', 'Peter']]);
});
