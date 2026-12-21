import { expect, it, vi } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { defensivePlan } from '#simulation/decisions/defense/alignment';
import { forceRaceTestTuning } from '#simulation/decisions/defense/force-race.fixture';
import { openingState } from './game-flow.ts';
import { resolveAdvancedPlay } from './advanced-plays.ts';
import { resolveObstruction } from './obstruction.ts';
import { baseCoordinates } from '#helpers/field-layout';

const context = { batterId: 'b', bases: ['r1', null, null] as const, outs: 1 };
const plan = defensivePlan(openingState, exhibitionFixture.home, 'right', 0);
const defense = {
  ...exhibitionFixture.home,
  defensivePlan: { ...plan, starts: { ...plan.starts, '2B': baseCoordinates[3] } },
};
const input = {
  context,
  defense,
  offense: exhibitionFixture.away,
  timing: forceRaceTestTuning,
  policy: { chance: 1, radius: 0.01 },
  play: resolveAdvancedPlay('single', context, { fromFirst: 'out' }),
  contact: {
    x: -0.6,
    y: 0.8,
    launchAngle: 0,
    kind: 'groundBall' as const,
    fielder: 'LF' as const,
    fielding: {
      fielder: 'LF' as const,
      reactionMs: 0,
      arrivalMs: 0,
      ballArrivalMs: 0,
      possessionMs: 20000,
    },
  },
};

it('awards the obstructed extra base while retaining the hit', () => {
  const result = resolveObstruction(input, () => 0);
  expect(result.play).toMatchObject({
    outcome: 'single',
    bases: ['b', null, 'r1'],
    outsRecorded: 0,
  });
  expect(result.contact?.obstruction).toMatchObject({ fielder: '2B', runnerId: 'r1', base: 3 });
  expect(result.play.liveBallRulings?.[0]).toMatchObject({
    kind: 'obstruction',
    affectedPlayerId: 'r1',
  });
});

it('does not call obstruction after the throw or for a defender making the play', () => {
  const roll = vi.fn(() => 0);
  expect(
    resolveObstruction(
      {
        ...input,
        contact: { ...input.contact, fielding: { ...input.contact.fielding, possessionMs: 1 } },
      },
      roll,
    ).play,
  ).toBe(input.play);
  const playing = {
    ...defense,
    defensivePlan: {
      ...plan,
      starts: { ...plan.starts, '2B': { x: 100, y: 100 }, '3B': baseCoordinates[3] },
    },
  };
  expect(resolveObstruction({ ...input, defense: playing }, roll).play).toBe(input.play);
  expect(roll).not.toHaveBeenCalled();
});
