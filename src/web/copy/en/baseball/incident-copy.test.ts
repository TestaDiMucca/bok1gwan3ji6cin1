import { expect, it } from 'vitest';
import type { IncidentDetail } from '#models/game-result';
import { incidentLabel } from './baseball.ts';

it('describes pickoff outcomes and uncaught-third-strike reaches', () => {
  const base: IncidentDetail = {
    kind: 'pickoff',
    inning: 1,
    batting: 'away',
    pitcherId: 'p',
    actions: [],
    defense: [],
  };
  expect(incidentLabel(base)).toBe('Pickoff attempt');
  expect(
    incidentLabel({ ...base, actions: [{ type: 'out', runnerId: 'r', from: 1, at: 1 }] }),
  ).toBe('Runner picked off');
  expect(incidentLabel({ ...base, kind: 'uncaughtThirdStrike', batterReached: true })).toBe(
    'Uncaught third strike · batter reaches',
  );
});
