import { expect, it, vi } from 'vitest';
import { illegalPlateBlock, insideParkBlock, samplePlateBlock } from './home-plate-block.ts';

it('distinguishes an impediment from possession and a legitimate throw', () => {
  const action = {
    blockMs: 800,
    possessionMs: 900,
    runnerMs: 950,
    impedesRunner: true,
    legitimateThrow: false,
  };
  expect(illegalPlateBlock(action)).toBe(true);
  expect(illegalPlateBlock({ ...action, legitimateThrow: true })).toBe(false);
  expect(illegalPlateBlock({ ...action, impedesRunner: false })).toBe(false);
  expect(illegalPlateBlock({ ...action, blockMs: 900 })).toBe(false);
  expect(illegalPlateBlock({ ...action, runnerMs: 700 })).toBe(false);
});

it('only samples a close catcher tag and preserves the timing evidence', () => {
  const roll = vi.fn(() => 0);
  const policy = { chance: 1, windowMs: 180 };
  expect(samplePlateBlock('P', 'r', 1000, 900, 950, policy, roll)).toBeUndefined();
  expect(samplePlateBlock('C', 'r', 1000, 900, 1100, policy, roll)).toBeUndefined();
  expect(roll).not.toHaveBeenCalled();
  expect(samplePlateBlock('C', 'r', 1000, 900, 950, policy, roll)).toEqual({
    runnerId: 'r',
    blockMs: 720,
    possessionMs: 900,
  });
});

it('changes an inside-the-park tag to a safe award only with block evidence', () => {
  const contact = {
    x: 0,
    y: 1,
    kind: 'flyBall' as const,
    launchAngle: 30,
    insidePark: { runnerHomeMs: 1000, tagMs: 950, result: 'out' as const },
    fielding: {
      fielder: 'CF' as const,
      reactionMs: 0,
      arrivalMs: 500,
      ballArrivalMs: 400,
      possessionMs: 500,
      throwArrivalMs: 900,
    },
  };
  expect(insideParkBlock(contact, 'b', { chance: 1, windowMs: 180 }, () => 0)).toMatchObject({
    insidePark: { result: 'safe' },
    plateBlock: { runnerId: 'b', possessionMs: 900 },
  });
  expect(insideParkBlock(contact, 'b', undefined, () => 0)).toBeUndefined();
});
