import { expect, it, vi } from 'vitest';
import type { BattedBall } from '#models/game-result';
import { infieldFly } from './infield-fly.ts';
import { resolveV3Play } from '#simulation/decisions/pitch-contact/contact-v3';

it('declares an ordinary infield popup only with first and second occupied and fewer than two outs', () => {
  const contact: BattedBall = { x: -0.1, y: 0.3, launchAngle: 65, kind: 'popup', fielder: 'SS' };
  const context = { batterId: 'batter', bases: ['first', 'second', null] as const, outs: 0 };
  const random = vi.fn(() => 0.5);
  expect(infieldFly('popout', contact, context, undefined, random)).toBeUndefined();
  expect(
    infieldFly('popout', contact, { ...context, outs: 2 }, { dropChance: 1 }, random),
  ).toBeUndefined();
  expect(
    infieldFly(
      'popout',
      contact,
      { ...context, bases: ['first', null, null] },
      { dropChance: 1 },
      random,
    ),
  ).toBeUndefined();
  expect(
    infieldFly('lineout', { ...contact, kind: 'lineDrive' }, context, { dropChance: 1 }, random),
  ).toBeUndefined();
  expect(
    infieldFly('popout', { ...contact, fielder: 'LF' }, context, { dropChance: 1 }, random),
  ).toBeUndefined();
  expect(random).not.toHaveBeenCalled();
  expect(infieldFly('popout', contact, context, { dropChance: 1 }, random)).toMatchObject({
    infieldFlyDropped: true,
  });
  expect(
    infieldFly(
      'popout',
      contact,
      { ...context, bases: ['first', 'second', 'third'], outs: 1 },
      { dropChance: 0 },
      random,
    ),
  ).toMatchObject({ infieldFlyDropped: false });
});

it('reconstructs a dropped declaration as one ordinary out without advancing error-only runners', () => {
  const decision = {
    outcome: 'infieldFly' as const,
    contact: {
      x: -0.1,
      y: 0.3,
      launchAngle: 65,
      kind: 'popup' as const,
      fielder: 'SS' as const,
      infieldFlyDropped: true,
    },
  };
  const actual = { batterId: 'batter', bases: ['error-runner', 'second', null] as const, outs: 1 };
  const clean = { ...actual, bases: [null, 'second', null] as const };
  expect(resolveV3Play(decision, actual)).toMatchObject({
    outsRecorded: 1,
    bases: actual.bases,
    scoredPlayerIds: [],
  });
  expect(resolveV3Play(decision, clean, true)).toMatchObject({
    outcome: 'popout',
    outsRecorded: 1,
    bases: clean.bases,
    scoredPlayerIds: [],
  });
});
