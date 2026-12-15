import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { AvailablePitcher } from '#models/exhibition';
import { battingOrder, fieldingLineup, fielderAt } from './assignments.ts';

it('uses the assigned defenders even when batting positions differ', () => {
  const team = exhibitionFixture.home;
  const starter = team.lineup.find(({ position }) => position === 'C')!;
  const assigned = { ...starter, id: 'assigned-catcher' };
  const defense = {
    ...team,
    available: { bench: [assigned], relief: [] },
    assignments: {
      battingOrder: team.lineup.map(({ id }) => id),
      fielders: {
        C: assigned.id,
        '1B': team.lineup.find(({ position }) => position === '1B')!.id,
        '2B': team.lineup.find(({ position }) => position === '2B')!.id,
        '3B': team.lineup.find(({ position }) => position === '3B')!.id,
        SS: team.lineup.find(({ position }) => position === 'SS')!.id,
        LF: team.lineup.find(({ position }) => position === 'LF')!.id,
        CF: team.lineup.find(({ position }) => position === 'CF')!.id,
        RF: team.lineup.find(({ position }) => position === 'RF')!.id,
        P: team.startingPitcher.id,
      },
    },
  };

  expect(fielderAt(defense, 'C')).toMatchObject({ id: assigned.id, position: 'C' });
  expect(fieldingLineup(defense)).toHaveLength(9);
  expect(fieldingLineup(defense).map(({ id }) => id)).toContain(assigned.id);
  expect(fieldingLineup(defense).map(({ id }) => id)).not.toContain(starter.id);
});

it('keeps a two-way bench batter profile when the same player is also in relief', () => {
  const team = exhibitionFixture.home;
  const battingProfile = { contact: 0.91, power: 0.73 };
  const pitcher = {
    ...team.startingPitcher,
    id: 'two-way-reliever',
    repertoire: {},
    workloadRole: 'long' as const,
    twoWay: {
      role: 'batter' as const,
      position: 'DH' as const,
      battingProfile,
      bats: 'right' as const,
      penaltyScale: 0.5,
    },
  } as unknown as AvailablePitcher;
  const batter = {
    ...pitcher,
    position: 'DH' as const,
    battingProfile,
    trainedPitcher: true,
  };
  const assigned = {
    ...team,
    available: { bench: [batter], relief: [pitcher] },
    assignments: {
      battingOrder: [...team.lineup.map(({ id }) => id), batter.id],
      fielders: team.assignments?.fielders ?? {
        ...Object.fromEntries(
          team.lineup
            .filter(({ position }) => position !== 'DH')
            .map(({ id, position }) => [position, id]),
        ),
        P: team.startingPitcher.id,
      },
    },
  };

  expect(battingOrder(assigned).at(-1)).toMatchObject({
    id: batter.id,
    position: 'DH',
    battingProfile: batter.battingProfile,
  });
});
