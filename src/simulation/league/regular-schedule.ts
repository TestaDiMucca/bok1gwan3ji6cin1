import { expandedSchedule } from '#simulation/league/scheduling/expanded-schedule';
import { isleSchedule } from '#simulation/league/scheduling/isle-schedule';
import { randomFor, sampleDistinct } from '#helpers/generation/selection';
import { isEligibleIsles } from '#helpers/league-season-eligibility';
import type { LeagueDivision, SeasonPreset } from '#models/league/league';
import { seasonFormat } from './season-format.ts';
import {
  expandSeries,
  interleaveSeries,
  verifySchedule,
  type SchedulePosition,
  type VenuePair,
} from './series-schedule.ts';

export type RegularSeasonGame = VenuePair & SchedulePosition;

interface SeriesPair {
  readonly first: string;
  readonly second: string;
  readonly firstHostsOpening: boolean;
}

const divisionSize = 5;
const divisionPassOffsets = [0, 1, 2, 3, 4, 0, 1, 2] as const;
const fiveClubCrossRounds = [3, 3, 2, 3, 3] as const;
const sixClubCrossRounds = [4, 2, 2, 2, 2, 2] as const;
const reducedCrossRounds = [2] as const;

export function regularSeasonGameCount(preset: SeasonPreset): number {
  return seasonFormat(preset).gamesPerClub;
}

/** A complete odd-club cycle gives each club one bye and plays every opponent once. */
export function standaloneGameCount(preset: SeasonPreset, clubs: number): number {
  const target = regularSeasonGameCount(preset);
  return clubs % 2 ? Math.ceil(target / (clubs - 1)) * (clubs - 1) : target;
}

export function generateRegularSchedule(
  divisions: readonly LeagueDivision[],
  seed: number,
  preset: SeasonPreset,
): RegularSeasonGame[] {
  const clubIds = validateDivisions(divisions, preset);
  if (clubIds.length % 2) {
    const count = standaloneGameCount(preset, clubIds.length);
    const games = isleSchedule(clubIds, seed, count);
    verifySchedule(games, clubIds, count);
    return games;
  }
  const isles = isEligibleIsles(divisions.map(({ teams }) => teams.length));
  if (
    isles &&
    (preset === 'quarter' || preset === 'short' || (preset === 'full' && clubIds.length === 5))
  ) {
    const games = isleSchedule(clubIds, seed, regularSeasonGameCount(preset));
    verifySchedule(games, clubIds, regularSeasonGameCount(preset));
    return games;
  }
  if (!legacyDivisions(divisions)) {
    const games = expandedSchedule(divisions, seed, preset);
    verifySchedule(games, clubIds, regularSeasonGameCount(preset));
    return games;
  }
  const games =
    preset === 'short'
      ? shortSchedule(divisions, seed)
      : expandSeries(withinLeagueSeries(divisions, seed, false));
  verifySchedule(games, clubIds, regularSeasonGameCount(preset));
  return games;
}

function validateDivisions(
  divisions: readonly LeagueDivision[],
  preset: SeasonPreset = 'full',
): string[] {
  const clubIds = divisions.flatMap(({ teams }) => teams.map(({ id }) => id));
  const singleDivisionIsle = isEligibleIsles(divisions.map(({ teams }) => teams.length));
  if (
    divisions.length < 1 ||
    divisions.length > 4 ||
    divisions.some(({ teams }) => teams.length === 0) ||
    clubIds.length < 4 ||
    clubIds.length > 24 ||
    (preset === 'quarter' && !singleDivisionIsle) ||
    new Set(clubIds).size !== clubIds.length ||
    new Set(divisions.map(({ id }) => id)).size !== divisions.length
  ) {
    throw new Error(
      'The regular season requires one to four nonempty divisions and four to twenty-four distinct clubs.',
    );
  }
  return clubIds;
}

function legacyDivisions(divisions: readonly LeagueDivision[]) {
  const size = divisions[0]?.teams.length;
  return divisions.length === 2 && (size === 5 || size === 6) && divisions[1].teams.length === size;
}

export function withinLeagueSeries(
  divisions: readonly LeagueDivision[],
  seed: number,
  reserveInterleague: boolean,
): VenuePair[][] {
  validateDivisions(divisions);
  if (!legacyDivisions(divisions))
    throw new Error('Interleague requires two equal five- or six-club divisions.');
  const [first, second] = divisions.map(({ id, teams }) =>
    sampleDistinct(
      teams.map((team) => team.id),
      teams.length,
      randomFor(seed, `schedule/${id}`),
    ),
  );
  const odd = first.length === divisionSize;
  const crossCounts = reserveInterleague
    ? reducedCrossRounds
    : odd
      ? fiveClubCrossRounds
      : sixClubCrossRounds;
  const divisionRounds = odd ? fiveClubRounds(first, second) : sixClubRounds(first, second);
  const crossRounds = crossCounts.flatMap((count, offset) =>
    Array.from({ length: count }, () =>
      first.map((_, club) => crossDivision(first, second, club, offset)),
    ),
  );
  const shuffledCross = sampleDistinct(
    crossRounds,
    crossRounds.length,
    randomFor(seed, 'schedule/cross-series'),
  );
  return alternateVenues(interleaveSeries(divisionRounds, shuffledCross));
}

function fiveClubRounds(first: readonly string[], second: readonly string[]): SeriesPair[][] {
  return divisionPassOffsets.flatMap((offset) =>
    first.map((_, bye) => [
      ...withinDivision(first, bye),
      ...withinDivision(second, wrap(bye + offset)),
      crossDivision(first, second, bye, offset),
    ]),
  );
}

function sixClubRounds(first: readonly string[], second: readonly string[]): SeriesPair[][] {
  const cycle = first
    .slice(1)
    .map((_, round) => [...roundRobin(first, round), ...roundRobin(second, round)]);
  return divisionPassOffsets.flatMap(() => cycle);
}

function roundRobin(clubs: readonly string[], round: number): SeriesPair[] {
  const rotating = clubs.slice(1);
  const order = [clubs[0], ...rotating.slice(round), ...rotating.slice(0, round)];
  return order.slice(0, order.length / 2).map((id, index) => ({
    first: id,
    second: order[order.length - 1 - index],
    firstHostsOpening: (index + round) % 2 === 0,
  }));
}

function alternateVenues(series: readonly (readonly SeriesPair[])[]): VenuePair[][] {
  const appearances = new Map<string, number>();
  return series.map((round) =>
    round.map(({ first, second, firstHostsOpening }) => {
      const key = `${first}\0${second}`;
      const previous = appearances.get(key) ?? 0;
      appearances.set(key, previous + 1);
      // Alternate parks for each pair. The two odd cross matchings start in opposite divisions.
      return (previous % 2 === 0) === firstHostsOpening
        ? { homeId: first, awayId: second }
        : { homeId: second, awayId: first };
    }),
  );
}

function withinDivision(clubs: readonly string[], bye: number): SeriesPair[] {
  return [1, 2].map((distance) => {
    const a = wrap(bye + distance);
    const b = wrap(bye - distance);
    return {
      first: clubs[Math.min(a, b)],
      second: clubs[Math.max(a, b)],
      firstHostsOpening: Math.abs(a - b) <= 2,
    };
  });
}

function crossDivision(
  first: readonly string[],
  second: readonly string[],
  club: number,
  offset: number,
): SeriesPair {
  return {
    first: first[club],
    second: second[(club + offset) % second.length],
    firstHostsOpening: offset % 2 === 0,
  };
}

function wrap(index: number): number {
  return (index + divisionSize) % divisionSize;
}

function shortSchedule(divisions: readonly LeagueDivision[], seed: number): RegularSeasonGame[] {
  const clubs = divisions.map(({ id, teams }) =>
    sampleDistinct(
      teams.map((team) => team.id),
      teams.length,
      randomFor(seed, `short/${id}`),
    ),
  );
  const size = clubs[0].length;
  const colors = size === divisionSize ? [0, 1, 0, 1, 2] : [0, 1, 0, 1, 0, 1];
  const firstLeg = [0, 1, 2].flatMap((round) => {
    const pairs = clubs.flatMap((division) =>
      colors.flatMap((color, index) =>
        color === round ? [[division[index], division[(index + 1) % size]]] : [],
      ),
    );
    clubs[0].forEach((id, index) => {
      if (colors[index] !== round && colors[(index + size - 1) % size] !== round)
        pairs.push([id, clubs[1][index]]);
    });
    return pairs.map(([homeId, awayId], index) => ({
      slate: round + 1,
      slot: index + 1,
      homeId,
      awayId,
    }));
  });
  return [
    ...firstLeg,
    ...firstLeg.map(({ slate, homeId, awayId, slot }) => ({
      slate: slate + 3,
      homeId: awayId,
      awayId: homeId,
      slot,
    })),
  ];
}
