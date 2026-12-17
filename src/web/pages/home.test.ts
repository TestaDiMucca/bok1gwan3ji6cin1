import { expect, it } from 'vitest';
import type {
  LeagueDirectoryEntry,
  LeagueOverview,
  LeagueScheduledGame,
} from '#models/league/league';
import { refreshHomeGames, selectHomeGames } from './home.ts';

const league: LeagueDirectoryEntry = {
  id: 'sun',
  name: 'Sun League',
  classification: 'sun',
  currentSlate: 1,
  seasonCount: 1,
  clubCount: 2,
  season: { number: 1, preset: 'short', mode: 'constant' },
};

function game(id: string, wins: number): LeagueScheduledGame {
  const team = (name: string) => ({
    id: `${id}-${name}`,
    name,
    location: name,
    abbreviation: name,
    record: { wins, losses: 0 },
  });
  return { id, slate: 1, phase: 'regular', away: team('Away'), home: team('Home') };
}

function overview(games: LeagueScheduledGame[]): LeagueOverview {
  return {
    id: league.id,
    name: league.name,
    divisions: [],
    upcoming: { number: 1, totalSlates: 10, games },
    season: {
      id: 'sun-1',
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

it('keeps selected games in order as scores and available games change', () => {
  const initial = new Map([['sun', overview([game('first', 2), game('second', 1)])]]);
  const selected = selectHomeGames([league], initial, 42, 2);
  const updated = {
    ...game('second', 5),
    status: {
      state: 'live' as const,
      inning: 3,
      batting: 'home' as const,
      away: { runs: 1, hits: 2, errors: 0, innings: [1, 0, null] },
      home: { runs: 2, hits: 3, errors: 0, innings: [0, 2, null] },
    },
  };
  const refreshed = refreshHomeGames(
    selected,
    [league],
    new Map([['sun', overview([game('new', 10), updated])]]),
  );

  expect(refreshed.map(({ game: entry }) => entry.id)).toEqual(['first', 'second']);
  expect(refreshed[0]).toBe(selected[0]);
  expect(refreshed[1].game.status?.home.runs).toBe(2);
});
