import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { BattedBall } from '#models/game-result';
import type { TagUpTuning } from '#simulation/models/v3-tuning';
import { chooseOtherTagUp, resolveOtherTagUp } from './tag-up.ts';

const tuning: TagUpTuning = {
  minimumDepth: 0.52,
  attempt: 1,
  thrownOut: 0.2,
  maxAdjustment: 0.05,
  maxRareOdds: 1.25,
};
const contact: BattedBall = { x: 0, y: 0.8, kind: 'flyBall', launchAngle: 30, fielder: 'CF' };
const first = exhibitionFixture.away.lineup[0].id;
const second = exhibitionFixture.away.lineup[1].id;
const batterId = exhibitionFixture.away.lineup[2].id;
const context = { batterId, bases: [first, null, null] as const, outs: 0 };
const inputs = {
  context,
  offense: exhibitionFixture.away,
  defense: exhibitionFixture.home,
  outcome: 'flyout' as const,
  contact,
};

it('selects a runner with an open base only after an eligible catch', () => {
  expect(chooseOtherTagUp(inputs, tuning, () => 0.5)).toEqual({ from: 1, result: 'safe' });
  expect(
    chooseOtherTagUp(
      { ...inputs, context: { ...context, bases: [first, second, null] } },
      tuning,
      () => 0.5,
    ),
  ).toEqual({ from: 2, result: 'safe' });
  expect(
    chooseOtherTagUp(
      { ...inputs, context: { ...context, bases: [first, second, 'third'] } },
      tuning,
      () => 0,
    ),
  ).toBeUndefined();
  expect(
    chooseOtherTagUp({ ...inputs, context: { ...context, outs: 2 } }, tuning, () => 0),
  ).toBeUndefined();
  expect(chooseOtherTagUp({ ...inputs, outcome: 'single' }, tuning, () => 0)).toBeUndefined();
});

it('records the caught fly and a safe advance, or an inning-ending tag with no sacrifice fly', () => {
  expect(resolveOtherTagUp({ from: 1, result: 'safe' }, 'flyout', context)).toMatchObject({
    outcome: 'flyout',
    bases: [null, first, null],
    outsRecorded: 1,
    returnBase: 2,
    retirements: [],
  });
  expect(
    resolveOtherTagUp({ from: 2, result: 'out' }, 'lineout', {
      ...context,
      bases: [first, second, null],
      outs: 1,
    }),
  ).toMatchObject({
    outcome: 'lineout',
    bases: [first, null, null],
    outsRecorded: 2,
    retirements: [{ playerId: second, base: 3 }],
    actions: [
      { type: 'out', playerId: batterId, kind: 'batterBeforeFirst', base: 1 },
      { type: 'out', playerId: second, kind: 'tag', base: 3 },
    ],
  });
  expect(() =>
    resolveOtherTagUp({ from: 1, result: 'safe' }, 'flyout', {
      ...context,
      bases: [first, second, null],
    }),
  ).toThrow('Invalid tag-up');
});

it('uses the ordinary catch when clean-inning reconstruction has different runners or outs', async () => {
  const { resolveV3Play } = await import('#simulation/decisions/pitch-contact/contact-v3');
  const decision = {
    outcome: 'flyout' as const,
    tagUpOther: { from: 1 as const, result: 'out' as const },
  };
  for (const alternate of [
    { ...context, bases: [null, null, null] as const },
    { ...context, bases: [first, second, null] as const },
    { ...context, outs: 2 },
  ]) {
    expect(resolveV3Play(decision, alternate, true)).toMatchObject({
      outcome: 'flyout',
      bases: alternate.bases,
      outsRecorded: 1,
    });
  }
  expect(() => resolveV3Play(decision, { ...context, bases: [null, null, null] }, false)).toThrow(
    'Invalid tag-up',
  );
});
