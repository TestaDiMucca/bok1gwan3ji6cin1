import type {
  PlayoffBracket,
  PlayoffFormat,
  PlayoffGame,
  PlayoffMatchup,
  PlayoffRound,
  PlayoffSeed,
  PlayoffSeries,
  PlayoffSeriesId,
} from '#models/league/playoffs';
import { buildSeededBracket, type BracketSource } from '#helpers/bracket/seeded-bracket';

export function projectPlayoffs(
  seeds: readonly PlayoffSeed[],
  format: PlayoffFormat,
  games: readonly PlayoffGame[],
): { bracket: PlayoffBracket; nextGames: readonly PlayoffMatchup[] } {
  const ordered = [...seeds].sort((a, b) => a.seed - b.seed);
  const rounds = buildSeededBracket(ordered);
  const bySeries = new Map<string, PlayoffSeries>();
  const resolve = (source: BracketSource<PlayoffSeed>) =>
    source.kind === 'entry' ? source.entry : bySeries.get(source.of)?.winner;
  for (const slot of rounds.flat()) {
    const [a, b] = [resolve(slot.higher), resolve(slot.lower)];
    const [higher, lower] = a && b ? [a, b].sort((x, y) => x.seed - y.seed) : [];
    const bestOf = slot.round === 'final' ? format.finalGames : format.semifinalGames;
    bySeries.set(slot.id, readSeries(slot.id, slot.round, bestOf, games, higher, lower));
  }
  const series = [...bySeries.values()];
  const bracket = { seeds: ordered, series, champion: bySeries.get('final')?.winner?.team };
  if (games.some(({ status }) => status?.state !== 'final')) return { bracket, nextGames: [] };
  const open = rounds
    .map((round) => round.map(({ id }) => bySeries.get(id)!))
    .find((round) => round.some(({ winner }) => !winner));
  return { bracket, nextGames: (open ?? []).map(nextMatchup).filter((game) => game !== undefined) };
}

function readSeries(
  id: PlayoffSeriesId,
  round: PlayoffRound,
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
    round,
    bestOf,
    higher,
    lower,
    wins,
    winner,
    games,
  };
}

function winnerOfGame(game: PlayoffGame, score: NonNullable<PlayoffGame['status']>): string {
  if (score.forfeitingSide) return score.forfeitingSide === 'home' ? game.away.id : game.home.id;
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
