export const homeCopy = {
  home: 'Home',
  scores: 'Scores',
  noGames: 'No games are available yet.',
  activeStreaks: 'Active streaks',
  hittingStreaks: 'Hitting streaks',
  scorelessStreaks: 'Scoreless pitching',
  streakGames: (count: number) => `${count} ${count === 1 ? 'game' : 'games'}`,
  scorelessInnings: (innings: string) => `${innings} IP`,
  noStreaks: 'No active streaks yet.',
  streaksLoading: 'Streak leaders are loading…',
  streaksError: 'Streak leaders could not be loaded.',
  league: (team: string, league: string) => `${team} · ${league}`,
};
