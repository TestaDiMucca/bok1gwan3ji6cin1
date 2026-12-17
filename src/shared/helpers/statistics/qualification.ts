// More plate appearances per club game raise the minimum for batting rate leaders.
export const battingAppearancesPerClubGame = 3.1;
// Three outs per club game require a pitcher to average one inning per game.
export const pitchingOutsPerClubGame = 3;

export function requiredBattingAppearances(clubGames: number) {
  return Math.round(battingAppearancesPerClubGame * clubGames);
}

export function requiredPitchingOuts(clubGames: number) {
  return pitchingOutsPerClubGame * clubGames;
}
