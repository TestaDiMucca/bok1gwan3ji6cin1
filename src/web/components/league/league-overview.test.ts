import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import type { LeagueOverview, LeagueSlate } from '#models/league/league';
import { LeagueHome } from './league-overview.tsx';

vi.mock('#components/portraits/appearance', () => ({ IdentityMark: () => null }));

const side = { id: 'team', name: 'Team', abbreviation: 'TM', location: 'City' };
const game = {
  id: 'game',
  slate: 2,
  phase: 'regular',
  away: side,
  home: side,
  status: {
    state: 'live',
    inning: 1,
    batting: 'away',
    away: { runs: 0, hits: 0, errors: 0, innings: [] },
    home: { runs: 0, hits: 0, errors: 0, innings: [] },
  },
};
const slate = {
  number: 2,
  totalSlates: 8,
  status: 'live',
  games: [game],
} as unknown as LeagueSlate;
const league = {
  id: 'league',
  name: 'League',
  divisions: [],
  previous: { ...slate, number: 1 },
  upcoming: slate,
  season: {
    number: 1,
    mode: 'constant',
    preset: 'short',
    phase: 'regular',
    progress: { state: 'live', slate: 2 },
    rules: { regulationInnings: 9, designatedHitter: true },
  },
} as unknown as LeagueOverview;
function render(value: LeagueOverview) {
  return renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(LeagueHome, { league: value })),
  );
}

it('shows the current round before past games while a game is live, including postseason', () => {
  const html = render(league);
  expect(html).toContain('Current round');
  expect(html).toContain('Previous round');
  expect(html).not.toContain('Upcoming round');
  expect(html.indexOf('Current round')).toBeLessThan(html.indexOf('Previous round'));
  expect(
    render({ ...league, season: { ...league.season, phase: 'postseason', mode: 'real-time' } }),
  ).toContain('Current game day');
});

it('shows published Moon mercy rules in the league overview', () => {
  const configured = {
    ...league,
    season: {
      ...league.season,
      rules: {
        regulationInnings: 7,
        designatedHitter: true,
        regularSeasonAutomaticRunner: false,
        postseasonAutomaticRunner: false,
        mercyRule: { runsAhead: 10, afterInning: 5, postseason: false },
      },
    },
  } as unknown as LeagueOverview;
  expect(render(configured)).toContain('Mercy rule: 10 runs ahead after inning 5');
});

it.each([
  {
    designatedHitter: true,
    generalDesignatedHitter: true,
    label: 'Designated hitter may cover a fielding position',
  },
  { designatedHitter: false, continuousBattingOrder: true, label: 'Continuous batting order' },
])('shows the published Moon lineup rule $label', ({ label, ...rules }) => {
  const configured = {
    ...league,
    season: { ...league.season, rules: { ...league.season.rules, ...rules } },
  };
  expect(render(configured)).toContain(label);
});

it('keeps a live current round first when progress metadata is stale', () => {
  const stale = {
    ...league,
    season: { ...league.season, progress: { state: 'paused', slate: 2 } },
  } as unknown as LeagueOverview;
  const html = render(stale);
  expect(html.indexOf('Current round')).toBeLessThan(html.indexOf('Previous round'));
});

it('keeps a resting round current above past games', () => {
  const resting = {
    ...league,
    upcoming: { ...slate, status: 'resting', games: [] },
    previous: { ...slate, number: 1, status: 'final' },
    season: { ...league.season, progress: { state: 'resting', slate: 2 } },
  } as unknown as LeagueOverview;
  const html = render(resting);
  expect(html.indexOf('Current round')).toBeLessThan(html.indexOf('Previous round'));
  expect(html).toContain('Resting');
});

it('keeps previous and upcoming sections when no game is playing', () => {
  const final = { ...game, status: { ...game.status, state: 'final' } };
  const pending = {
    ...league,
    upcoming: { ...slate, status: 'scheduled', games: [final] },
  } as unknown as LeagueOverview;
  expect(render(pending)).toContain('Previous round');
  expect(render(pending)).toContain('Upcoming round');
  const paused = {
    ...league,
    upcoming: { ...slate, status: 'scheduled', games: [final] },
    season: { ...league.season, progress: { state: 'paused', slate: 2 } },
  } as LeagueOverview;
  expect(render(paused)).toContain('Previous round');
  expect(render(paused)).toContain('Upcoming round');
});
