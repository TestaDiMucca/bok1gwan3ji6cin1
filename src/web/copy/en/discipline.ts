import type { Tactic } from '#models/discipline';

export const disciplineCopy = {
  title: 'Discipline',
  tendencies: 'Prohibited tactics',
  proneTo: (tactics: readonly string[]) => `Tendencies: ${tactics.join(', ')}`,
  selected: (count: number) => `${count} selected`,
  tactics: {
    signStealing: 'Sign stealing',
    spitball: 'Spitball',
    peds: 'PEDs',
    pineTar: 'Pine tar',
    batDoctoring: 'Bat doctoring',
  } satisfies Record<Tactic, string>,
  suspended: (games: number) => `${games} games suspended`,
  served: (games: number, total: number) => `${games} of ${total} games served`,
  returned: 'Returned',
  evidence: 'Review evidence',
};
