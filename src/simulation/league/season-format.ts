import type { LeagueRules, SeasonPreset } from '#models/league/league';

const formats = {
  full: { gamesPerClub: 162, semifinalGames: 3, finalGames: 5, interleagueEligible: true },
  short: { gamesPerClub: 6, semifinalGames: 1, finalGames: 3, interleagueEligible: false },
  quarter: { gamesPerClub: 40, semifinalGames: 1, finalGames: 3, interleagueEligible: false },
} as const;

export function seasonFormat(preset: SeasonPreset) {
  return formats[preset];
}

export function seasonPlayoffFormat(
  preset: SeasonPreset,
  rules: Pick<LeagueRules, 'playoffFormat'>,
) {
  const format = seasonFormat(preset);
  return rules.playoffFormat === 'single-division-final-three'
    ? { ...format, teams: 2 as const, finalGames: 3 }
    : format;
}
