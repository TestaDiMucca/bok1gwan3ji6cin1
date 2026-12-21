import { expect, it } from 'vitest';
import { lapsingTuning } from '#data/differentiation/lapsing-tuning';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { BattedBall } from '#models/game-result';
import { resolveV3Play } from '#simulation/decisions/pitch-contact/contact-v3';
import { advancedFielding } from './fielding.ts';
import { fieldingLapse } from './lapsing.ts';

const team = exhibitionFixture.home;
const defense = {
  ...team,
  lineup: team.lineup.map((player) => ({
    ...player,
    quirks: [{ key: 'lapsing' as const, strength: 1 }],
  })),
};
const contact: BattedBall = {
  kind: 'groundBall',
  x: 0.1,
  y: 0.3,
  launchAngle: -5,
  fielder: 'SS',
  fielding: {
    fielder: 'SS',
    reactionMs: 100,
    arrivalMs: 300,
    ballArrivalMs: 400,
    possessionMs: 400,
    releaseMs: 500,
    throwArrivalMs: 1300,
    opportunity: { version: 1, expectedOuts: 0.95 },
  },
};
const result = { outcome: 'groundout' as const, contact };
const context = { defense, bases: ['runner', null, null], tuning: lapsingTuning, race: () => 0.5 };

it('turns a routine fielding play into an attributable error and leaves difficult plays alone', () => {
  const lapse = fieldingLapse(result, { ...context, field: () => 0, throw: () => 1 });
  expect(lapse).toMatchObject({
    outcome: 'reachedOnError',
    contact: { fielding: { fielder: 'SS', misplay: 'muff', ordinaryOut: 'groundout' } },
  });
  const playContext = { batterId: 'batter', bases: ['runner', null, null] as const, outs: 0 };
  expect(resolveV3Play(lapse, playContext)).toMatchObject({
    outcome: 'reachedOnError',
    bases: ['batter', 'runner', null],
  });
  expect(resolveV3Play(lapse, playContext, true)).toMatchObject({
    outcome: 'groundout',
    outsRecorded: 1,
  });
  const difficult = {
    ...result,
    contact: {
      ...contact,
      fielding: { ...contact.fielding!, opportunity: { version: 1 as const, expectedOuts: 0.2 } },
    },
  };
  expect(fieldingLapse(difficult, { ...context, field: () => 0, throw: () => 0 })).toBe(difficult);
});

it('records a throw to an empty base as a choice without an error or an out', () => {
  const lapse = fieldingLapse(result, { ...context, field: () => 1, throw: () => 0 });
  const play = resolveV3Play(lapse, { batterId: 'batter', bases: ['runner', null, null], outs: 2 });
  expect(play).toMatchObject({
    outcome: 'fieldersChoice',
    bases: ['batter', 'runner', null],
    outsRecorded: 0,
  });
  expect(advancedFielding(lapse.contact, play, 'batter').defense.at(-1)?.at).toEqual({
    kind: 'base',
    base: 3,
  });
  expect(lapse.contact.fielding?.misplay).toBeUndefined();
  expect(
    fieldingLapse(result, {
      ...context,
      bases: [null, 'runner', null],
      field: () => 1,
      throw: () => 0,
    }),
  ).toBe(result);
});
