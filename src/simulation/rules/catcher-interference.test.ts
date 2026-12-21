import { expect, it } from 'vitest';
import { resolveCatcherInterference } from './catcher-interference.ts';
import { resolvePlay } from './play-resolution.ts';

const context = { batterId: 'b', bases: ['r1', 'r2', 'r3'] as const, outs: 2 };

it('awards forced advances when the hindered swing does not produce a better play', () => {
  const out = resolvePlay('groundout', context);
  expect(resolveCatcherInterference(out, context)).toMatchObject({
    outcome: 'catcherInterference',
    bases: ['b', 'r1', 'r2'],
    scoredPlayerIds: ['r3'],
    outsRecorded: 0,
  });
});

it('keeps a successful batted play when all runners advance', () => {
  const hit = resolvePlay('single', context);
  expect(resolveCatcherInterference(hit, context)).toBe(hit);
});
