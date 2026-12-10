import { randomFor, sampleDistinct } from '#helpers/generation/selection';
import type { LeagueDivision, LeagueTeamSummary } from '#models/league/league';
import type { PlayoffSeed } from '#models/league/playoffs';

export interface RegularSeasonDecision {
  readonly awayId: string;
  readonly homeId: string;
  readonly winnerId: string;
  readonly slate: number;
  readonly slot: number;
  readonly interleague?: boolean;
}

type Tiebreak = NonNullable<PlayoffSeed['tiebreak']>;

interface ClubResult {
  readonly opponent: string;
  readonly won: boolean;
  readonly inDivision: boolean;
}

interface Club {
  readonly team: LeagueTeamSummary;
  readonly divisionId: string;
  readonly games: ClubResult[];
}

interface WinRecord {
  readonly wins: number;
  readonly played: number;
}

interface RankedClub {
  readonly club: Club;
  readonly tiebreak?: Tiebreak;
}

const bracketSize = 4;

export function qualifyPlayoffs(
  divisions: readonly LeagueDivision[],
  games: readonly RegularSeasonDecision[],
  seed: number,
  ranking: 'wins' | 'percentage' = 'percentage',
  entrants: 2 | 4 = 4,
): PlayoffSeed[] {
  return rankPlayoffRace(divisions, games, seed, ranking).slice(0, entrants);
}

export function rankPlayoffRace(
  divisions: readonly LeagueDivision[],
  games: readonly RegularSeasonDecision[],
  seed: number,
  ranking: 'wins' | 'percentage' = 'percentage',
): PlayoffSeed[] {
  const clubs = buildClubs(divisions, games);
  const winners = divisions.map(
    ({ id }) =>
      rankClubs(
        clubs.filter(({ divisionId }) => divisionId === id),
        seed,
        ranking,
      )[0],
  );
  const winnerIds = new Set(winners.map(({ club }) => club.team.id));
  const divisionReasons = new Map(winners.map(({ club, tiebreak }) => [club.team.id, tiebreak]));
  const divisionSeeds = rankClubs(
    winners.map(({ club }) => club),
    seed,
    ranking,
  );
  const wildCardSlots = bracketSize - winners.length;
  const wildCards =
    wildCardSlots > 0
      ? rankClubs(
          clubs.filter(({ team }) => !winnerIds.has(team.id)),
          seed,
          ranking,
        )
      : [];

  return [...divisionSeeds, ...wildCards].map(({ club, tiebreak }, index) => {
    const reason = tiebreak ?? divisionReasons.get(club.team.id);
    const berth = index < winners.length ? 'division' : 'wildCard';
    return { team: club.team, seed: index + 1, berth, ...(reason && { tiebreak: reason }) };
  });
}

function buildClubs(
  divisions: readonly LeagueDivision[],
  games: readonly RegularSeasonDecision[],
): Club[] {
  if (
    divisions.length < 1 ||
    divisions.length > bracketSize ||
    divisions.some(({ teams }) => teams.length === 0)
  ) {
    throw new Error('Playoff qualification requires one to four nonempty divisions.');
  }
  const clubs = divisions.flatMap(({ id, teams }) =>
    teams.map((team): Club => ({ team, divisionId: id, games: [] })),
  );
  const byId = new Map(clubs.map((club) => [club.team.id, club]));
  if (
    clubs.length < bracketSize ||
    byId.size !== clubs.length ||
    new Set(divisions.map(({ id }) => id)).size !== divisions.length
  ) {
    throw new Error(
      'Playoff qualification requires distinct divisions and at least four distinct clubs.',
    );
  }

  for (const game of [...games].sort((a, b) => a.slate - b.slate || a.slot - b.slot))
    recordDecision(byId, game);
  return clubs;
}

function recordDecision(
  clubs: ReadonlyMap<string, Club>,
  { awayId, homeId, winnerId, interleague }: RegularSeasonDecision,
): void {
  const away = clubs.get(awayId);
  const home = clubs.get(homeId);
  if (
    (!away && !home) ||
    ((!away || !home) && !interleague) ||
    awayId === homeId ||
    (winnerId !== awayId && winnerId !== homeId)
  ) {
    throw new Error('A regular-season decision must have a known participant and a valid winner.');
  }
  const inDivision = Boolean(away && home && away.divisionId === home.divisionId);
  away?.games.push({ opponent: homeId, won: winnerId === awayId, inDivision });
  home?.games.push({ opponent: awayId, won: winnerId === homeId, inDivision });
}

function rankClubs(
  clubs: readonly Club[],
  seed: number,
  ranking: 'wins' | 'percentage',
): RankedClub[] {
  const groups =
    ranking === 'wins' ? groupByWins(clubs) : groupByRecord(clubs, ({ games }) => record(games));
  return groups.flatMap((group) => rankTiedClubs(group, seed));
}

function groupByWins(clubs: readonly Club[]): Club[][] {
  const byWins = new Map<number, Club[]>();
  for (const club of clubs) {
    const wins = record(club.games).wins;
    const group = byWins.get(wins) ?? [];
    group.push(club);
    byWins.set(wins, group);
  }
  return [...byWins].sort(([a], [b]) => b - a).map(([, group]) => group);
}

function rankTiedClubs(clubs: readonly Club[], seed: number, reason?: Tiebreak): RankedClub[] {
  if (clubs.length === 1) return [{ club: clubs[0], tiebreak: reason }];

  const head = headToHeadGroups(clubs);
  if (head.length > 1) return head.flatMap((group) => rankTiedClubs(group, seed, 'headToHead'));

  const division = divisionGroups(clubs);
  if (division.length > 1)
    return division.flatMap((group) => rankTiedClubs(group, seed, 'division'));

  const recent = recentGroups(clubs);
  if (recent.length > 1) return recent.flatMap((group) => rankTiedClubs(group, seed, 'recent'));

  const ordered = [...clubs].sort((a, b) => {
    if (a.team.id === b.team.id) return 0;
    return a.team.id < b.team.id ? -1 : 1;
  });
  const draw = randomFor(seed, `playoffs/${JSON.stringify(ordered.map(({ team }) => team.id))}`);
  return sampleDistinct(ordered, ordered.length, draw).map((club) => ({ club, tiebreak: 'draw' }));
}

function headToHeadGroups(clubs: readonly Club[]): Club[][] {
  const allFaced = clubs.every((club) =>
    clubs.every(
      (other) => club === other || club.games.some(({ opponent }) => opponent === other.team.id),
    ),
  );
  if (!allFaced) return [];
  const ids = new Set(clubs.map(({ team }) => team.id));
  return groupByRecord(clubs, ({ games }) =>
    record(games.filter(({ opponent }) => ids.has(opponent))),
  );
}

function divisionGroups(clubs: readonly Club[]): Club[][] {
  if (clubs.some(({ games }) => !games.some(({ inDivision }) => inDivision))) return [];
  return groupByRecord(clubs, ({ games }) => record(games.filter(({ inDivision }) => inDivision)));
}

function recentGroups(clubs: readonly Club[]): Club[][] {
  if (clubs.some(({ games }) => games.length === 0)) return [];
  const earliestHalf = Math.max(...clubs.map(({ games }) => Math.floor(games.length / 2)));
  for (let added = 0; added <= earliestHalf; added++) {
    const groups = groupByRecord(clubs, ({ games }) =>
      record(games.slice(-Math.ceil(games.length / 2) - added)),
    );
    if (groups.length > 1) return groups;
  }
  return [];
}

function groupByRecord(clubs: readonly Club[], evaluate: (club: Club) => WinRecord): Club[][] {
  const sorted = clubs
    .map((club) => ({ club, record: evaluate(club) }))
    .sort((a, b) => compareRecords(b.record, a.record));
  const groups: { record: WinRecord; clubs: Club[] }[] = [];
  for (const { club, record } of sorted) {
    const previous = groups.at(-1);
    if (previous && compareRecords(previous.record, record) === 0) previous.clubs.push(club);
    else groups.push({ record, clubs: [club] });
  }
  return groups.map(({ clubs }) => clubs);
}

function compareRecords(a: WinRecord, b: WinRecord): number {
  return a.wins * Math.max(1, b.played) - b.wins * Math.max(1, a.played);
}

function record(games: readonly ClubResult[]): WinRecord {
  return { wins: games.filter(({ won }) => won).length, played: games.length };
}
