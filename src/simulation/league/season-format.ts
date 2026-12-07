import type { SeasonPreset } from '#models/league/league';

const formats = {
  full: { gamesPerClub: 162, semifinalGames: 3, finalGames: 5, interleagueEligible: true },
  short: { gamesPerClub: 6, semifinalGames: 1, finalGames: 3, interleagueEligible: false },
} as const;

export function seasonFormat(preset: SeasonPreset) {
  return formats[preset];
}
