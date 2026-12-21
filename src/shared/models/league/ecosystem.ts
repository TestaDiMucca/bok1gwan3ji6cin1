export const leagueEcosystems = ['men', 'women', 'open'] as const;
export type LeagueEcosystem = (typeof leagueEcosystems)[number];

export const ecosystemLabels: Record<LeagueEcosystem, string> = {
  men: 'Men’s',
  women: 'Women’s',
  open: 'Open',
};

export function isLeagueEcosystem(value: unknown): value is LeagueEcosystem {
  return leagueEcosystems.some((ecosystem) => ecosystem === value);
}
