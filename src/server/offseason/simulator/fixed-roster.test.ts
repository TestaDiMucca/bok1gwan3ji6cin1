import { expect, it } from 'vitest';
import { fixedRosterAssignments, type SimulatorTeamRoster } from './fixed-roster.ts';

it('keeps the roster-weighted fixed share exact and distributes small move pools by role', () => {
  const teams = Array.from({ length: 10 }, (_, index) => roster(`club-${index}`));
  const first = fixedRosterAssignments(teams, 90, 71);
  const second = fixedRosterAssignments(teams, 90, 71);

  expect(second).toEqual(first);
  expect(first.reduce((sum, team) => sum + team.fixedPlayerIds.length, 0)).toBe(225);
  for (const team of first) {
    expect([22, 23]).toContain(team.fixedPlayerIds.length);
    const source = teams.find(({ teamId }) => teamId === team.teamId)!;
    const mobile = source.players.filter(({ id }) => !team.fixedPlayerIds.includes(id));
    expect(mobile.some(({ role }) => role === 'batter')).toBe(true);
    expect(mobile.some(({ role }) => role === 'pitcher')).toBe(true);
    expect(
      team.fixedPlayerIds.some(
        (id) => source.players.find((player) => player.id === id)?.role === 'pitcher',
      ),
    ).toBe(true);
    expect(
      team.fixedPlayerIds.some(
        (id) => source.players.find((player) => player.id === id)?.profile.position === 'C',
      ),
    ).toBe(true);
  }
});

it('supports zero, full, and rounded edge percentages', () => {
  const teams = Array.from({ length: 4 }, (_, index) => roster(`club-${index}`));
  const zero = fixedRosterAssignments(teams, 0, 19);
  const full = fixedRosterAssignments(teams, 100, 19);
  const one = fixedRosterAssignments(teams, 1, 19);
  const ninetyNine = fixedRosterAssignments(teams, 99, 19);

  expect(zero.every(({ fixedPlayerIds }) => fixedPlayerIds.length === 0)).toBe(true);
  expect(full.reduce((sum, team) => sum + team.fixedPlayerIds.length, 0)).toBe(100);
  expect(one.reduce((sum, team) => sum + team.fixedPlayerIds.length, 0)).toBe(1);
  expect(ninetyNine.reduce((sum, team) => sum + team.fixedPlayerIds.length, 0)).toBe(99);
});

function roster(teamId: string): SimulatorTeamRoster {
  const positions = [
    'C',
    'SS',
    'CF',
    '2B',
    '3B',
    '1B',
    'LF',
    'RF',
    'DH',
    'DH',
    'DH',
    'DH',
    'DH',
  ] as const;
  return {
    teamId,
    players: [
      ...positions.map((position, index) => ({
        id: `${teamId}-batter-${index}`,
        role: 'batter' as const,
        profile: { id: `${teamId}-batter-${index}`, name: `Batter ${index}`, position },
      })),
      ...Array.from({ length: 12 }, (_, index) => ({
        id: `${teamId}-pitcher-${index}`,
        role: 'pitcher' as const,
        profile: {
          id: `${teamId}-pitcher-${index}`,
          name: `Pitcher ${index}`,
          position: 'P' as const,
        },
      })),
    ],
  };
}
