export const exhibitionScenarios = [
  { id: 'double-play', label: 'Double play', seed: 5, checkpoint: 53 },
  { id: 'advancing-groundout', label: 'Advancing groundout', seed: 10, checkpoint: 4 },
  { id: 'cutoff-hold', label: 'Runner held by the cutoff', seed: 1, checkpoint: 74 },
  { id: 'outfield-assist', label: 'Outfield assist', seed: 4, checkpoint: 10 },
] as const;

export type ExhibitionScenario = typeof exhibitionScenarios[number];
