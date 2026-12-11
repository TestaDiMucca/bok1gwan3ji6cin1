import { randomFor, sampleDistinct } from '#helpers/generation/selection';
import type { SchedulePosition, VenuePair } from '#simulation/league/series-schedule';

type Matchup = { homeId: string; awayId: string };

export function isleSchedule(
  clubIds: readonly string[],
  seed: number,
  gamesPerClub: number,
): (VenuePair & SchedulePosition)[] {
  const shuffled = sampleDistinct(clubIds, clubIds.length, randomFor(seed, 'isle-schedule/clubs'));
  const rounds = roundRobin(shuffled);
  const games: (Matchup & SchedulePosition)[] = [];
  const cycleCount = Math.floor(gamesPerClub / (clubIds.length - 1));
  const remainder = gamesPerClub % (clubIds.length - 1);
  let slate = 0;

  for (let cycle = 0; cycle < cycleCount; cycle++) {
    for (let offset = 0; offset < rounds.length; offset++) {
      const round = rounds[(offset + cycle) % rounds.length];
      slate = appendSlate(games, round, slate);
    }
  }
  if (clubIds.length === 5 && remainder === 2) {
    const ring = shuffled.map((club, index) => ({
      homeId: club,
      awayId: shuffled[(index + 1) % shuffled.length],
    }));
    for (const round of [[ring[0], ring[2]], [ring[1], ring[3]], [ring[4]]])
      slate = appendSlate(games, round, slate);
  } else for (const round of rounds.slice(0, remainder)) slate = appendSlate(games, round, slate);

  balanceVenues(games, shuffled, gamesPerClub / 2);
  return games;
}

function roundRobin(clubs: readonly string[]): Matchup[][] {
  const rotating: (string | null)[] = clubs.length % 2 ? [...clubs, null] : [...clubs];
  const rounds: Matchup[][] = [];
  for (let round = 0; round < rotating.length - 1; round++) {
    const games: Matchup[] = [];
    for (let index = 0; index < rotating.length / 2; index++) {
      const first = rotating[index];
      const second = rotating[rotating.length - 1 - index];
      if (first !== null && second !== null) games.push({ homeId: first, awayId: second });
    }
    rounds.push(games);
    rotating.splice(1, 0, rotating.pop()!);
  }
  return rounds;
}

function appendSlate(
  schedule: (Matchup & SchedulePosition)[],
  games: readonly Matchup[],
  slate: number,
): number {
  const next = slate + 1;
  games.forEach((game, slot) => schedule.push({ ...game, slate: next, slot: slot + 1 }));
  return next;
}

function balanceVenues(
  games: (Matchup & SchedulePosition)[],
  clubs: readonly string[],
  targetHomes: number,
): void {
  if (!Number.isInteger(targetHomes) || targetHomes < 1)
    throw new Error('An Isle schedule needs an even number of games per club.');
  const adjacent = new Map(clubs.map((id) => [id, [] as { edge: number; other: string }[]]));
  games.forEach(({ homeId, awayId }, edge) => {
    adjacent.get(homeId)!.push({ edge, other: awayId });
    adjacent.get(awayId)!.push({ edge, other: homeId });
  });

  const used = new Set<number>();
  const directed: { edge: number; home: string; away: string }[] = [];
  for (const start of clubs) {
    if (adjacent.get(start)!.every(({ edge }) => used.has(edge))) continue;
    const stack: { club: string; incoming?: { edge: number; from: string } }[] = [{ club: start }];
    while (stack.length) {
      const current = stack.at(-1)!;
      const next = adjacent.get(current.club)!.find(({ edge }) => !used.has(edge));
      if (next) {
        used.add(next.edge);
        stack.push({ club: next.other, incoming: { edge: next.edge, from: current.club } });
      } else {
        const { club, incoming } = stack.pop()!;
        if (incoming) directed.push({ edge: incoming.edge, home: incoming.from, away: club });
      }
    }
  }

  if (used.size !== games.length) throw new Error('Unable to orient every Isle schedule matchup.');
  for (const { edge, home, away } of directed.reverse()) {
    games[edge].homeId = home;
    games[edge].awayId = away;
  }
  const homeCount = new Map(clubs.map((id) => [id, 0]));
  for (const { homeId } of games) homeCount.set(homeId, homeCount.get(homeId)! + 1);
  if ([...homeCount.values()].some((count) => count !== targetHomes))
    throw new Error('The Isle schedule does not balance home and away games.');
}
