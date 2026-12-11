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
  gamesPerClub: number,
): void {
  const home = new Map(clubs.map((id) => [id, 0]));
  const appearances = new Map(clubs.map((id) => [id, 0]));
  const gamesBySlate = new Set<string>();
  const clubsBySlate = new Set<string>();
  const slates = new Set<number>();
  for (const game of games) {
    if (!Number.isSafeInteger(game.slot) || game.slot < 1) {
      throw new Error(`Invalid assignment in regular-season slate ${game.slate}.`);
    }
    const gameKey = `${game.slate}\0${game.slot}`;
    if (gamesBySlate.has(gameKey))
      throw new Error(`Invalid assignment in regular-season slate ${game.slate}.`);
    gamesBySlate.add(gameKey);
    slates.add(game.slate);
    for (const id of [game.homeId, game.awayId]) {
      const key = `${game.slate}\0${id}`;
      if (!home.has(id) || game.slate < 1 || clubsBySlate.has(key)) {
        throw new Error(`Invalid assignment in regular-season slate ${game.slate}.`);
      }
      clubsBySlate.add(key);
      appearances.set(id, appearances.get(id)! + 1);
    }
    home.set(game.homeId, (home.get(game.homeId) ?? 0) + 1);
  }
  const totalSlates = Math.max(0, ...slates);
  if (slates.size !== totalSlates) throw new Error('The regular-season slates are not contiguous.');
  if ([...appearances.values()].some((games) => games !== gamesPerClub))
    throw new Error(
      `The regular season does not give every club the same number of games: ${[...appearances.values()].join(', ')}.`,
    );
  if ([...home.values()].some((games) => games !== gamesPerClub / 2))
    throw new Error('The regular season does not balance home and away games.');
}
