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

it('shows only the current round while an actual game is live, including postseason', () => {
  const html = render(league);
  expect(html).toContain('Current round');
  expect(html).not.toContain('Previous round');
  expect(html).not.toContain('Upcoming round');
  expect(
    render({ ...league, season: { ...league.season, phase: 'postseason', mode: 'real-time' } }),
  ).toContain('Current game day');
});

it('keeps previous and upcoming sections when no game is playing', () => {
  const final = { ...game, status: { ...game.status, state: 'final' } };
  const pending = {
    ...league,
    upcoming: { ...slate, games: [final] },
  } as unknown as LeagueOverview;
  expect(render(pending)).toContain('Previous round');
  expect(render(pending)).toContain('Upcoming round');
  const paused = {
    ...league,
    season: { ...league.season, progress: { state: 'paused', slate: 2 } },
  } as LeagueOverview;
  expect(render(paused)).toContain('Previous round');
  expect(render(paused)).toContain('Upcoming round');
});
