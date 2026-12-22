import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import type {
  CareerBatting,
  CareerTotals,
  PlayerCareerStats,
  PlayerGameLog,
} from '#models/league/league-stats';
import { PlayerCareer } from './player-career.tsx';
import { usePlayerGameLog } from '#hooks/use-league';

const mocks = vi.hoisted(() => ({ usePlayerGameLog: vi.fn() }));
vi.mock('#hooks/use-league', () => ({ usePlayerGameLog: mocks.usePlayerGameLog }));
vi.mock('#hooks/use-league-scope', () => ({ useLeagueId: () => 'continental' }));
vi.mock('#components/portraits/appearance', () => ({ IdentityMark: () => null }));

const batting: CareerBatting = {
  games: 1,
  atBats: 3,
  runs: 0,
  hits: 1,
  runsBattedIn: 0,
  walks: 0,
  strikeouts: 1,
  homeRuns: 0,
  totalBases: 1,
  plateAppearances: 3,
  hitByPitch: 0,
  sacrificeFlies: 0,
  sacrificeBunts: 0,
  groundedIntoDoublePlay: 0,
  stolenBases: 0,
  caughtStealing: 0,
  doubles: 0,
  triples: 0,
};
const totals: CareerTotals = {
  batting,
  pitching: null,
  fielding: [],
  fieldingAvailability: 'recorded',
};
const player: PlayerCareerStats = {
  id: 'player-1',
  name: 'Test Player',
  position: '1B',
  team: {
    id: 'north-1',
    name: 'North Club',
    location: 'North',
    abbreviation: 'NOR',
    leagueId: 'continental',
  },
  biography: {},
  seasons: [],
  totals: {
    regular: totals,
    postseason: { ...totals, batting: null },
  },
};

function renderCareer() {
  return renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(PlayerCareer, { player })),
  );
}

it('shows the league name in player value rows without exposing its id', () => {
  vi.mocked(usePlayerGameLog).mockReturnValue({
    result: { status: 'loading' },
    retry: vi.fn(),
    replace: vi.fn(),
    current: true,
  });
  const leagueId = '93de685d-9346-4000-9000-000000000000';
  const value = {
    opsPlus: null,
    eraPlus: null,
    eraPlusProvisional: false,
    provisional: false,
    war: {
      batting: 1.4,
      pitching: null,
      fielding: null,
      position: null,
      total: 1.4,
      version: 'v1',
    },
  };
  const withValue: PlayerCareerStats = {
    ...player,
    publicSeasons: [
      {
        seasonId: 's1',
        season: { number: 1, name: "Dec '26 Season", abbreviation: 'DEC26' },
        leagueId,
        leagueName: 'Northern League',
        value,
      },
    ],
    publicValue: value,
  };
  const markup = renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(PlayerCareer, { player: withValue })),
  );
  expect(markup).toContain('Northern League');
  expect(markup).not.toContain(leagueId);
});

it('places player value immediately after the scouting report', () => {
  vi.mocked(usePlayerGameLog).mockReturnValue({
    result: { status: 'loading' },
    retry: vi.fn(),
    replace: vi.fn(),
    current: true,
  });
  const markup = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(PlayerCareer, { player, scoutingReport: <h3>Scouting report</h3> }),
    ),
  );
  const report = markup.indexOf('Scouting report');
  const value = markup.indexOf('Player value');
  expect(report).toBeGreaterThan(-1);
  expect(value).toBeGreaterThan(report);
  expect(markup.slice(report, value)).toContain('player-value-panel');
});

beforeEach(() => {
  vi.mocked(usePlayerGameLog).mockReset();
});

it('keeps career stats available while the game log loads independently', () => {
  vi.mocked(usePlayerGameLog).mockReturnValue({
    result: { status: 'loading' },
    retry: vi.fn(),
    replace: vi.fn(),
    current: true,
  });

  const markup = renderCareer();

  expect(markup).toContain('Career statistics');
  expect(markup).toContain('Loading game log…');
});

it('shows per-game hitting with the season-to-date average and disables empty disciplines', () => {
  const gameLog: PlayerGameLog = {
    mode: 'constant',
    hitting: [
      {
        gameId: 'game-1',
        day: 2,
        slot: 1,
        team: { id: 'north-1', name: 'North Club', abbreviation: 'NOR' },
        line: batting,
        seasonToDate: batting,
      },
    ],
    pitching: [],
  };
  vi.mocked(usePlayerGameLog).mockReturnValue({
    result: { status: 'ready', value: gameLog },
    retry: vi.fn(),
    replace: vi.fn(),
    current: true,
  });

  const markup = renderCareer();

  expect(markup).toContain('G2');
  expect(markup).toContain('NOR');
  expect(markup).toContain('.333');
  expect(markup).toContain('Game log stats');
  expect(markup).toContain('Hitting');
  expect(markup).toContain('Pitching');
  const careerPanelStart = markup.indexOf(
    '<section class="league-panel player-career-panel" aria-label="Career statistics">',
  );
  const careerPanelEnd = markup.indexOf('</section>', careerPanelStart);
  const careerPanel = markup.slice(careerPanelStart, careerPanelEnd);
  const outerHeadingControls = markup.indexOf('class="player-career-controls"');
  expect(outerHeadingControls).toBeGreaterThan(-1);
  expect(outerHeadingControls).toBeLessThan(careerPanelStart);
  expect(careerPanel).not.toContain('player-career-controls');
  expect(careerPanel).toContain('player-career-panel-controls');
  expect(careerPanel).toContain('role="radiogroup" aria-label="Career statistics"');
  expect(careerPanel).toContain('<table class="season-stats"');
  expect(careerPanel.match(/class="league-panel(?:\s|")/g)).toHaveLength(1);
  const gameLogOptions = markup.match(
    /<div class="tab-block-options" role="group" aria-label="Game log stats">([\s\S]*?)<\/div>/,
  )?.[1];
  expect(gameLogOptions).toContain('aria-pressed="true">Hitting</button>');
  expect(gameLogOptions).toContain('aria-pressed="false" disabled="">Pitching</button>');
});

it('selects the available discipline when the initial choice has no stats', () => {
  const pitching = {
    outs: 3,
    hits: 0,
    runs: 0,
    walks: 0,
    strikeouts: 1,
    pitches: 12,
    starts: 1,
    appearances: 1,
    earnedRuns: 0,
    hitBatters: 0,
    homeRunsAllowed: 0,
    battersFaced: 4,
    strikes: 8,
    groundOuts: 1,
    airOuts: 1,
  };
  const gameLog: PlayerGameLog = {
    mode: 'constant',
    hitting: [],
    pitching: [
      {
        gameId: 'game-1',
        day: 3,
        slot: 1,
        team: { id: 'north-1', name: 'North Club', abbreviation: 'NOR' },
        line: pitching,
        seasonToDate: pitching,
      },
    ],
  };
  vi.mocked(usePlayerGameLog).mockReturnValue({
    result: { status: 'ready', value: gameLog },
    retry: vi.fn(),
    replace: vi.fn(),
    current: true,
  });

  const markup = renderCareer();
  const gameLogOptions = markup.match(
    /<div class="tab-block-options" role="group" aria-label="Game log stats">([\s\S]*?)<\/div>/,
  )?.[1];

  expect(markup).toContain('G3');
  expect(gameLogOptions).toContain('aria-pressed="false" disabled="">Hitting</button>');
  expect(gameLogOptions).toContain('aria-pressed="true">Pitching</button>');
});

it('shows the venue-local MM/DD date for real-time game logs', () => {
  const gameLog: PlayerGameLog = {
    mode: 'real-time',
    hitting: [
      {
        gameId: 'game-1',
        day: 2,
        slot: 1,
        scheduledAt: Date.parse('2026-04-02T02:30:00Z'),
        homeTimeZone: 'America/Los_Angeles',
        team: { id: 'north-1', name: 'North Club', abbreviation: 'NOR' },
        line: batting,
        seasonToDate: batting,
      },
    ],
    pitching: [],
  };
  vi.mocked(usePlayerGameLog).mockReturnValue({
    result: { status: 'ready', value: gameLog },
    retry: vi.fn(),
    replace: vi.fn(),
    current: true,
  });

  const markup = renderCareer();

  expect(markup).toContain('04/01');
});
