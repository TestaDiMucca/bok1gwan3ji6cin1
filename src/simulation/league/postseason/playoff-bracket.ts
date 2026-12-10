import type {
  PlayoffBracket,
  PlayoffFormat,
  PlayoffGame,
  PlayoffMatchup,
  PlayoffSeed,
  PlayoffSeries,
  PlayoffSeriesId,
} from '#models/league/playoffs';

export function projectPlayoffs(
  seeds: readonly PlayoffSeed[],
  format: PlayoffFormat,
  games: readonly PlayoffGame[],
): { bracket: PlayoffBracket; nextGames: readonly PlayoffMatchup[] } {
  const bySeed = new Map(seeds.map((entry) => [entry.seed, entry]));
  if (format.teams === 2) {
    const final = readSeries('final', format.finalGames, games, bySeed.get(1), bySeed.get(2));
    const bracket = {
      seeds: [...seeds].sort((a, b) => a.seed - b.seed),
      series: [final],
      champion: final.winner?.team,
    };
    if (games.some(({ status }) => status?.state !== 'final')) return { bracket, nextGames: [] };
    const next = nextMatchup(final);
    return { bracket, nextGames: next ? [next] : [] };
  }
  const first = readSeries(
    'semifinal-1',
    format.semifinalGames,
    games,
    bySeed.get(1),
    bySeed.get(4),
  );
  const second = readSeries(
    'semifinal-2',
    format.semifinalGames,
    games,
    bySeed.get(2),
    bySeed.get(3),
  );
  const finalists = [first.winner, second.winner]
    .filter((seed) => seed !== undefined)
    .sort((a, b) => a.seed - b.seed);
  const [higher, lower] = finalists.length === 2 ? finalists : [];
  const final = readSeries('final', format.finalGames, games, higher, lower);
  const series = [first, second, final];
  const bracket = {
    seeds: [...seeds].sort((a, b) => a.seed - b.seed),
    series,
    champion: final.winner?.team,
  };
  if (games.some(({ status }) => status?.state !== 'final')) return { bracket, nextGames: [] };
  return { bracket, nextGames: series.map(nextMatchup).filter((game) => game !== undefined) };
}

function readSeries(
  id: PlayoffSeriesId,
  bestOf: number,
  scheduled: readonly PlayoffGame[],
  higher?: PlayoffSeed,
  lower?: PlayoffSeed,
): PlayoffSeries {
  const games = scheduled
    .filter(({ seriesId }) => seriesId === id)
    .sort((a, b) => a.gameNumber - b.gameNumber);
  const wins = { higher: 0, lower: 0 };
  for (const game of games) {
    if (game.status?.state !== 'final') continue;
    const winnerId = winnerOfGame(game, game.status);
    if (winnerId === higher?.team.id) wins.higher++;
    else if (winnerId === lower?.team.id) wins.lower++;
    else throw new Error(`Playoff game ${game.id} has a winner outside its series.`);
  }
  const needed = Math.floor(bestOf / 2) + 1;
  const winner = wins.higher >= needed ? higher : wins.lower >= needed ? lower : undefined;
  return {
    id,
    round: id === 'final' ? 'final' : 'semifinal',
    bestOf,
    higher,
    lower,
    wins,
    winner,
    games,
  };
}

function winnerOfGame(game: PlayoffGame, score: NonNullable<PlayoffGame['status']>): string {
  if (score.away.runs === score.home.runs)
    throw new Error(`Final playoff game ${game.id} ended in a tie.`);
  return score.home.runs > score.away.runs ? game.home.id : game.away.id;
}

function nextMatchup(series: PlayoffSeries): PlayoffMatchup | undefined {
  const { higher, lower, winner } = series;
  if (!higher || !lower || winner) return undefined;
  const gameNumber = (series.games.at(-1)?.gameNumber ?? 0) + 1;
  if (gameNumber > series.bestOf)
    throw new Error(`Playoff series ${series.id} reached its game limit without a winner.`);
  const lowerHosts =
    series.round === 'final' &&
    (series.bestOf === 3 ? gameNumber === 2 : gameNumber === 3 || gameNumber === 4);
  return {
    seriesId: series.id,
    gameNumber,
    away: (lowerHosts ? higher : lower).team,
    home: (lowerHosts ? lower : higher).team,
  };
}
