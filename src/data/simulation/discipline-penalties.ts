import type { Tactic } from '#models/discipline';

// Suspension ranges are games in a 162-game season, by prior offense count.
const ranges = {
  equipment: [
    [4, 10],
    [15, 35],
    [45, 90],
    [120, 162],
  ],
  signs: [
    [8, 18],
    [30, 60],
    [80, 120],
    [140, 162],
  ],
  peds: [
    [30, 80],
    [100, 140],
    [162, 162],
  ],
} as const;

// Players gradually resume a tactic after this many games per offense, up to the check period.
export const disciplineCooldownGames = [5, 10, 15] as const;

export function disciplinePenaltyRange(
  tactic: Tactic,
  prior: number,
  scheduled: number,
): readonly [number, number] {
  const choices =
    ranges[tactic === 'signStealing' ? 'signs' : tactic === 'peds' ? 'peds' : 'equipment'];
  const tier = Math.min(choices.length - 1, Math.max(0, prior));
  const range = choices[tier];
  // Short seasons retain distinct minimum penalties until the season length is reached.
  const scale = (n: number) =>
    Math.max(
      Math.min(Math.max(1, scheduled), 2 ** tier),
      Math.ceil((n * Math.max(1, scheduled)) / 162),
    );
  return [scale(range[0]), scale(range[1])];
}
