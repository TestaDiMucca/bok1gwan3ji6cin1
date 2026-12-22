import { expect, it } from 'vitest';
import { umpirePolicy } from '#data/simulation/umpire-policy';
import { referenceZone } from '#simulation/decisions/umpires/calls';
import type { BattedBall } from '#models/game-result';
import { settleInsidePark } from './inside-park.ts';

it('scores an inside-park ruling before a third out is finalized', () => {
  const contact = {
    insidePark: {
      runnerHomeMs: 1000,
      tagMs: 1050,
      result: 'safe',
      runnerHomeTimes: { third: 700 },
    },
  } as unknown as BattedBall;
  const context = {
    batterId: 'batter',
    bases: [null, null, 'third'] as [null, null, string],
    outs: 2,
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
    policy: umpirePolicy,
    sequence: 1,
    roll: () => 0,
  };
  const out = settleInsidePark(contact, context, race)!;
  expect(out.umpireCall).toMatchObject({ reference: 'safe', ruling: 'out' });
  expect(out.outsRecorded).toBe(1);
  expect(out.scoredPlayerIds).toContain('third');
  expect(out.scoredPlayerIds).not.toContain('batter');
});
