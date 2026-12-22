import { expect, it } from 'vitest';
import { umpirePolicy } from '#data/simulation/umpire-policy';
import { referenceZone } from '#simulation/decisions/umpires/calls';
import { resolveV3Play } from './contact-v3.ts';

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
  baseRoll: () => 0,
};

it('applies a close first-base call with a runner on first and two outs', () => {
  const decision = {
    outcome: 'groundout' as const,
    contact: {
      x: 0,
      y: 0.4,
      kind: 'groundBall' as const,
      launchAngle: 0,
      fielder: 'SS' as const,
      firstBaseRace: { runnerMs: 1050, defenseMs: 1000 },
    },
  };
  const context = { batterId: 'batter', bases: ['runner', null, null] as const, outs: 2 };
  const play = resolveV3Play(decision, context, false, false, race);
  expect(play).toMatchObject({
    outcome: 'single',
    outsRecorded: 0,
    bases: ['batter', 'runner', null],
    umpireCall: { kind: 'base', base: 1, reference: 'out', ruling: 'safe' },
  });
  const force = resolveV3Play(
    { ...decision, advancement: { ground: 'forceAtSecond' } },
    context,
    false,
    false,
    race,
  );
  expect(force.umpireCall).toBeUndefined();
});
