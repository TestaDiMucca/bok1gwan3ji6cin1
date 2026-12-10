import { singleDivisionInterleague } from '#simulation/league/scheduling/single-division-interleague';
import { randomFor, sampleDistinct } from '#helpers/generation/selection';
import type { LeagueDivision } from '#models/league/league';
import {
  regularSeasonGameCount,
  withinLeagueSeries,
  type RegularSeasonGame,
} from './regular-schedule.ts';
import {
  expandSeries,
  interleaveSeries,
  verifySchedule,
  type VenuePair,
} from './series-schedule.ts';

export interface InterleagueClubGroup {
  readonly leagueId: string;
  readonly divisions: readonly LeagueDivision[];
}

export interface InterleagueGame extends RegularSeasonGame {
  readonly awayLeagueId: string;
  readonly homeLeagueId: string;
}

function clubsIn({ divisions }: InterleagueClubGroup): string[] {
  return divisions.flatMap(({ teams }) => teams.map(({ id }) => id));
}

export function generateInterleagueSchedule(
  leagues: readonly [InterleagueClubGroup, InterleagueClubGroup],
  seed: number,
): InterleagueGame[] {
  const [small, large] = [...leagues].sort(
    (a, b) => clubsIn(a).length - clubsIn(b).length || a.leagueId.localeCompare(b.leagueId),
  );
  const smallIds = clubsIn(small);
  const largeIds = clubsIn(large);
  const allClubs = [...smallIds, ...largeIds];
  const singleDivision =
    small.divisions.length === 1 &&
    large.divisions.length === 1 &&
    smallIds.length === largeIds.length &&
    smallIds.length >= 4 &&
    smallIds.length <= 12 &&
    smallIds.length % 2 === 0;
  if (
    singleDivision &&
    small.leagueId !== large.leagueId &&
    new Set(allClubs).size === allClubs.length
  ) {
    const schedule = singleDivisionInterleague([small, large], seed);
    verifySchedule(schedule, allClubs, regularSeasonGameCount('full'));
    const first = new Set(smallIds);
    return schedule.map((game) => ({
      ...game,
      awayLeagueId: first.has(game.awayId) ? small.leagueId : large.leagueId,
      homeLeagueId: first.has(game.homeId) ? small.leagueId : large.leagueId,
    }));
  }
  if (
    small.leagueId === large.leagueId ||
    smallIds.length !== 10 ||
    largeIds.length !== 12 ||
    new Set(allClubs).size !== allClubs.length
  ) {
    throw new Error('The paired calendar requires distinct ten- and twelve-club leagues.');
  }

  const smallRounds = withinLeagueSeries(small.divisions, seed, true);
  const largeRounds = withinLeagueSeries(large.divisions, seed, true);
  const localRounds = smallRounds.map((round, index) => [...round, ...largeRounds[index]]);
  const sharedRounds = interleagueRounds(partnerGroups(small, seed), partnerGroups(large, seed));
  const schedule = expandSeries(interleaveSeries(localRounds, sharedRounds));
  verifySchedule(schedule, allClubs, regularSeasonGameCount('full'));

  const smallerClubs = new Set(smallIds);
  const leagueOf = (club: string) => (smallerClubs.has(club) ? small.leagueId : large.leagueId);
  return schedule.map((game) => ({
    ...game,
    awayLeagueId: leagueOf(game.awayId),
    homeLeagueId: leagueOf(game.homeId),
  }));
}

function partnerGroups(league: InterleagueClubGroup, seed: number): string[][] {
  const ids = clubsIn(league);
  const clubs = sampleDistinct(ids, ids.length, randomFor(seed, `interleague/${league.leagueId}`));
  const half = clubs.length / 2;
  return [clubs.slice(0, half), clubs.slice(half)];
}

function interleagueRounds(small: readonly string[][], large: readonly string[][]): VenuePair[][] {
  // Each five-club group plays one six-club group. In each round the two idle clubs play each other.
  const firstLeg = large[0].map((_, round) => {
    const shared = small.flatMap((clubs, group) =>
      clubs.map((id, index) => {
        const opponent = large[group][(index + round) % large[group].length];
        return (round + group) % 2 === 0
          ? { homeId: id, awayId: opponent }
          : { homeId: opponent, awayId: id };
      }),
    );
    const idle = large[0].length - 1;
    const [first, second] = large.map((clubs) => clubs[(idle + round) % clubs.length]);
    const local =
      round % 2 === 0 ? { homeId: first, awayId: second } : { homeId: second, awayId: first };
    return [...shared, local];
  });
  return [
    ...firstLeg,
    ...firstLeg.map((round) =>
      round.map(({ homeId, awayId }) => ({ homeId: awayId, awayId: homeId })),
    ),
  ];
}
