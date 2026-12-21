import { expect, it } from 'vitest';
import type { BattedBall } from '#models/game-result';
import { settleInsidePark } from './inside-park.ts';
import { resolveV3Play } from '#simulation/decisions/pitch-contact/contact-v3';

const context = { batterId: 'b', bases: ['r1', null, 'r3'] as const, outs: 2 };

function contact(runnerArrival: number, tag: number): BattedBall {
  return {
    insidePark: {
      result: 'out',
      runnerHomeMs: 1000,
      tagMs: tag,
      runnerHomeTimes: { r3: runnerArrival, r1: 950 },
    },
  } as unknown as BattedBall;
}

it('scores a preceding runner only when home is reached before a third tag out', () => {
  expect(settleInsidePark(contact(400, 800), context)?.scoredPlayerIds).toEqual(['r3']);
  expect(settleInsidePark(contact(800, 800), context)?.scoredPlayerIds).toEqual([]);
});

it('keeps a safe inside-the-park run and the preceding runners', () => {
  const ball = contact(400, 1100);
  const safe = { ...ball, insidePark: { ...ball.insidePark!, result: 'safe' as const } };
  expect(settleInsidePark(safe, { ...context, outs: 0 })?.scoredPlayerIds).toEqual([
    'r3',
    'r1',
    'b',
  ]);
});

it('excludes runners absent from an error-free reconstruction', () => {
  const play = settleInsidePark(contact(400, 1100), {
    ...context,
    bases: ['r1', null, null],
    outs: 0,
  });
  expect(play?.scoredPlayerIds).toEqual(['r1']);
});

it('credits a triple on a blocking award and restores the tag for clean scoring', () => {
  const ball = contact(400, 950);
  const blocked = {
    ...ball,
    insidePark: { ...ball.insidePark!, result: 'safe' as const },
    plateBlock: { runnerId: 'b', blockMs: 700, possessionMs: 900 },
  };
  const decision = { outcome: 'triple' as const, contact: blocked };
  expect(resolveV3Play(decision, { ...context, outs: 0 })).toMatchObject({
    outcome: 'triple',
    scoredPlayerIds: ['r3', 'r1', 'b'],
  });
  expect(resolveV3Play(decision, context, true)).toMatchObject({
    outcome: 'triple',
    scoredPlayerIds: ['r3'],
    outsRecorded: 1,
  });
});
