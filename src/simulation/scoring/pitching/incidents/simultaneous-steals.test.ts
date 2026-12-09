import { expect, it } from 'vitest';
import { scoreSimultaneousSteals, type StealAttempt } from './simultaneous-steals.ts';

const steal: StealAttempt = { runnerId: 'a', from: 1, to: 2, startedBeforePitch: true };

it('credits a pre-pitch steal without charging the loose pitch when no extra base is gained', () => {
  expect(
    scoreSimultaneousSteals(
      'wildPitch',
      [steal],
      [{ type: 'advance', runnerId: 'a', from: 1, to: 2 }],
    ),
  ).toEqual({ stolenBases: ['a'], caughtStealing: [] });
});

it('charges a loose pitch when the stealer gains an extra base or a different runner advances', () => {
  expect(
    scoreSimultaneousSteals(
      'passedBall',
      [steal],
      [{ type: 'advance', runnerId: 'a', from: 1, to: 3 }],
    ),
  ).toEqual({ stolenBases: ['a'], caughtStealing: [], charge: 'passedBall' });
  expect(
    scoreSimultaneousSteals(
      'wildPitch',
      [steal],
      [
        { type: 'advance', runnerId: 'b', from: 3, to: 4 },
        { type: 'advance', runnerId: 'a', from: 1, to: 2 },
      ],
    ),
  ).toEqual({ stolenBases: ['a'], caughtStealing: [], charge: 'wildPitch' });
});

it('does not credit a steal or caught stealing for a runner who starts after the ball gets away', () => {
  expect(
    scoreSimultaneousSteals(
      'wildPitch',
      [{ ...steal, startedBeforePitch: false, outCause: 'loosePitch' }],
      [{ type: 'out', runnerId: 'a', from: 1, at: 2 }],
    ),
  ).toEqual({ stolenBases: [], caughtStealing: [] });
});

it('does not charge a misplay when an out precedes every advance and suppresses a failed double steal', () => {
  const second: StealAttempt = {
    runnerId: 'b',
    from: 2,
    to: 3,
    startedBeforePitch: true,
    outCause: 'stealAttempt',
  };
  expect(
    scoreSimultaneousSteals(
      'wildPitch',
      [steal, second],
      [
        { type: 'out', runnerId: 'b', from: 2, at: 3 },
        { type: 'advance', runnerId: 'a', from: 1, to: 2 },
      ],
    ),
  ).toEqual({ stolenBases: [], caughtStealing: ['b'] });
  expect(
    scoreSimultaneousSteals(
      'wildPitch',
      [steal, second],
      [
        { type: 'advance', runnerId: 'a', from: 1, to: 2 },
        { type: 'out', runnerId: 'b', from: 2, at: 3 },
      ],
    ),
  ).toEqual({ stolenBases: [], caughtStealing: ['b'] });
});

it('counts advance before an extra-base tag and rejects duplicate or nonadjacent attempts', () => {
  expect(
    scoreSimultaneousSteals(
      'wildPitch',
      [steal],
      [
        { type: 'advance', runnerId: 'a', from: 1, to: 2 },
        { type: 'out', runnerId: 'a', from: 2, at: 3 },
      ],
    ),
  ).toEqual({ stolenBases: ['a'], caughtStealing: [] });
  expect(() => scoreSimultaneousSteals('wildPitch', [steal, steal], [])).toThrow();
  expect(() => scoreSimultaneousSteals('wildPitch', [{ ...steal, to: 3 }], [])).toThrow();
});
