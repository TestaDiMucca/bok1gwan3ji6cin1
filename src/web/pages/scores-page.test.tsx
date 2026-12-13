import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import type {
  LeagueDirectoryEntry,
  LeagueOverview,
  LeagueScheduledGame,
} from '#models/league/league';
import { ScoresPage } from './scores.tsx';

const mocks = vi.hoisted(() => ({
  scoresData: {
    leagues: [] as LeagueDirectoryEntry[],
    overviews: new Map<string, LeagueOverview | null>(),
  },
}));

vi.mock('#hooks/use-polling-read', () => ({
  usePollingRead: () => ({
    result: { status: 'ready', value: mocks.scoresData },
    retry: vi.fn(),
    replace: vi.fn(),
    current: true,
  }),
}));
vi.mock('#components/portraits/appearance', () => ({ IdentityMark: () => null }));

function game(id: string): LeagueScheduledGame {
  const team = (name: string) => ({
    id: `${id}-${name}`,
    name,
    location: name,
    abbreviation: name,
    record: { wins: 1, losses: 0 },
  });
  return {
    id,
    slate: 1,
    phase: 'regular',
    away: team('Away'),
    home: team('Home'),
  };
}

it('shows a see-all link for a slate with more than six games', () => {
  const league: LeagueDirectoryEntry = {
    id: 'sun',
    name: 'Sun League',
    classification: 'sun',
    currentSlate: 1,
    seasonCount: 2,
    clubCount: 10,
    season: { number: 2, preset: 'full', mode: 'constant' },
  };
  const overview: LeagueOverview = {
    id: 'sun',
    name: 'Sun League',
    divisions: [],
    upcoming: {
      number: 4,
      totalSlates: 20,
      games: Array.from({ length: 7 }, (_, index) => game(`game-${index}`)),
    },
    season: {
      id: 'sun-2',
      number: 2,
      preset: 'full',
      mode: 'constant',
      rules: {
        regulationInnings: 9,
        designatedHitter: true,
        regularSeasonAutomaticRunner: false,
        postseasonAutomaticRunner: false,
      },
      schedulePublished: true,
      format: {
        gamesPerClub: 162,
        semifinalGames: 0,
        finalGames: 0,
        interleagueEligible: false,
      },
    },
  };
  mocks.scoresData.leagues = [league];
  mocks.scoresData.overviews = new Map([['sun', overview]]);

  const markup = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ScoresPage)));

  expect(markup).toContain('Round 4 of 20');
  expect(markup).toContain('href="/leagues/sun/schedule?slate=4#slate-4"');
  expect(markup).toContain('>See all</a>');
  expect(markup.match(/class="slate-matchup"/g)).toHaveLength(6);
});
