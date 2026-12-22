import { expect, it } from 'vitest';
import { umpirePolicy } from '#data/simulation/umpire-policy';
import { referenceZone } from '#simulation/decisions/umpires/calls';
import type { RunnerPlayEvent } from '#models/game-result';
import { adjudicateSteal } from './stealing.ts';

it('changes a close tag on a steal but never calls out a runner without a throw', () => {
  const steal: RunnerPlayEvent = {
    inning: 1,
    batting: 'away',
    runnerId: 'runner',
    from: 2,
    to: 3,
    outcome: 'caughtStealing',
    thrown: true,
    afterPlateAppearances: 0,
    defense: [{ fielder: '3B', at: { kind: 'base', base: 3 }, retires: 'runner' }],
    timing: { runnerArrivalMs: 1050, exchangeMs: 400, flightMs: 400, tagMs: 200 },
  };
  const race = {
    umpire: {
      version: 1 as const,
      crewId: 'crew',
      chief: 'Chief',
      zone: referenceZone,
      accuracy: 0,
      priorScore: null,
      comparablePitches: 0,
    },
    policy: { ...umpirePolicy, homeMissChance: 1 },
    sequence: 1,
    roll: () => 0,
  };
  const safe = adjudicateSteal(steal, race);
  expect(safe).toMatchObject({
    outcome: 'stolenBase',
    umpireCall: { base: 3, reference: 'out', ruling: 'safe' },
  });
  expect(safe.defense[0].retires).toBeUndefined();
  const noThrow = { ...steal, thrown: false, outcome: 'stolenBase' as const, defense: [] };
  expect(adjudicateSteal(noThrow, race)).toEqual(noThrow);
});
