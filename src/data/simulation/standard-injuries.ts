import type { InjuryTuning } from '#simulation/models/injury-tuning';

export const standardInjuries = {
  version: 1,
  pitcher: { chance: 0.00055, gamesOut: [5, 18] },
  batter: { chance: 0.00050, gamesOut: [3, 14] },
  runner: { chance: 0.00035, gamesOut: [3, 14] },
  fielder: { chance: 0.00028, gamesOut: [3, 14] },
} satisfies InjuryTuning;
