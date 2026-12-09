export interface VenuePair {
  readonly awayId: string;
  readonly homeId: string;
}

export interface SchedulePosition {
  readonly slate: number;
  readonly slot: number;
}

const gamesPerSeries = 3;

export function interleaveSeries<T>(primary: readonly T[], secondary: readonly T[]): T[] {
  const series: T[] = [];
  let next = 0;
  for (const [index, round] of primary.entries()) {
    const end = Math.floor(((index + 1) * secondary.length) / primary.length);
    series.push(round, ...secondary.slice(next, end));
    next = end;
  }
  return [...series, ...secondary.slice(next)];
}

export function expandSeries<T extends VenuePair>(
  series: readonly (readonly T[])[],
): (T & SchedulePosition)[] {
  return series.flatMap((round, index) =>
    Array.from({ length: gamesPerSeries }, (_, offset) =>
      round.map((matchup, slot) => ({
        ...matchup,
        slot: slot + 1,
        slate: index * gamesPerSeries + offset + 1,
      })),
    ).flat(),
  );
}

export function verifySchedule(
  games: readonly (VenuePair & SchedulePosition)[],
  clubs: readonly string[],
  totalSlates: number,
): void {
  const home = new Map(clubs.map((id) => [id, 0]));
  const gamesBySlate = new Set<string>();
  for (const game of games) {
    for (const id of [game.homeId, game.awayId]) {
      const key = `${game.slate}\0${id}`;
      if (!home.has(id) || game.slate < 1 || game.slate > totalSlates || gamesBySlate.has(key)) {
        throw new Error(`Invalid assignment in regular-season slate ${game.slate}.`);
      }
      gamesBySlate.add(key);
    }
    home.set(game.homeId, (home.get(game.homeId) ?? 0) + 1);
  }
  if (
    gamesBySlate.size !== clubs.length * totalSlates ||
    [...home.values()].some((games) => games !== totalSlates / 2)
  ) {
    throw new Error('The regular season is incomplete or has unbalanced venues.');
  }
}
