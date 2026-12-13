import { expect, it } from 'vitest';
import type {
  LeagueDirectoryEntry,
  LeagueOverview,
  LeagueScheduledGame,
} from '#models/league/league';
import { scoresLeagueCards } from './scores.ts';

function league(
  id: string,
  classification: LeagueDirectoryEntry['classification'],
  currentSlate: number,
  seasonCount = 1,
): LeagueDirectoryEntry {
  return {
    id,
    name: id,
    classification,
    currentSlate,
    seasonCount,
    clubCount: 2,
    season: { number: 1, preset: 'short', mode: 'constant' },
  };
}

function game(id: string, wins: number, state?: 'live'): LeagueScheduledGame {
  const team = (name: string) => ({
    id: `${id}-${name}`,
    name,
    location: name,
    abbreviation: name,
    record: { wins, losses: 0 },
  });
  return {
    id,
    slate: 1,
    phase: 'regular',
    away: team('Away'),
    home: team('Home'),
    ...(state && {
      status: {
        state,
        inning: 1,
        batting: 'away',
        away: { runs: 0, hits: 0, errors: 0, innings: [] },
        home: { runs: 0, hits: 0, errors: 0, innings: [] },
      },
    }),
  } as LeagueScheduledGame;
}

function overview(
  id: string,
  upcoming?: LeagueOverview['upcoming'],
  previous?: LeagueOverview['previous'],
): LeagueOverview {
  return {
    id,
    name: id,
    divisions: [],
    upcoming,
    previous,
    season: {
      id: `${id}-season`,
      number: 1,
      preset: 'short',
      mode: 'constant',
      rules: {
        regulationInnings: 9,
        designatedHitter: true,
        regularSeasonAutomaticRunner: false,
        postseasonAutomaticRunner: false,
      },
      schedulePublished: true,
      format: {
        gamesPerClub: 10,
        semifinalGames: 0,
        finalGames: 0,
        interleagueEligible: false,
      },
    },
  };
}

const slate = (games: LeagueScheduledGame[]) => ({
  number: 1,
  totalSlates: 10,
  games,
});

it('sorts leagues by directory order and games by combined team wins, capped at six', () => {
  const leagues = [league('earth', 'earth', 5), league('sun', 'sun', 3), league('moon', 'moon', 8)];
  const overviews = new Map(
    leagues.map(({ id }) => [
      id,
      overview(id, slate(Array.from({ length: 7 }, (_, index) => game(`game-${index}`, index)))),
    ]),
  );

  const cards = scoresLeagueCards(leagues, overviews);

  expect(cards.map(({ league }) => league.id)).toEqual(['sun', 'earth', 'moon']);
  expect(cards[0]?.games.map(({ id }) => id)).toEqual([
    'game-6',
    'game-5',
    'game-4',
    'game-3',
    'game-2',
    'game-1',
  ]);
  expect(cards[0]?.hasMore).toBe(true);
});

it('shows only live games across leagues when any live game exists', () => {
  const leagues = [league('sun', 'sun', 1), league('earth', 'earth', 1)];
  const overviews = new Map([
    ['sun', overview('sun', slate([game('live', 1, 'live'), game('scheduled', 10)]))],
    ['earth', overview('earth', slate([game('scheduled-other', 10)]))],
  ]);

  const cards = scoresLeagueCards(leagues, overviews);

  expect(cards.map(({ league, games }) => [league.id, games.map(({ id }) => id)])).toEqual([
    ['sun', ['live']],
  ]);
});

it('uses the previous slate when no upcoming slate exists', () => {
  const entry = league('sun', 'sun', 10);
  const cards = scoresLeagueCards(
    [entry],
    new Map([['sun', overview('sun', undefined, slate([game('previous', 2)]))]]),
  );

  expect(cards[0]?.slate.number).toBe(1);
  expect(cards[0]?.games.map(({ id }) => id)).toEqual(['previous']);
});
