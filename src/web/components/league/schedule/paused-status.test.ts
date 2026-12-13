import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
vi.mock('#components/portraits/appearance', () => ({ IdentityMark: () => 'team logo' }));
import type { LeagueScheduledGame } from '#models/league/league';
import { SlateGames, TeamLink } from '../league-schedule.tsx';
import { LeagueStatus } from '../league-labels.tsx';

const game = {
  id: 'game',
  slate: 1,
  away: { id: 'away', name: 'Away', abbreviation: 'AWY', location: 'Away' },
  home: { id: 'home', name: 'Home', abbreviation: 'HME', location: 'Home' },
  status: {
    state: 'live',
    inning: 7,
    batting: 'away',
    away: { runs: 2, hits: 3, errors: 0, innings: [] },
    home: { runs: 1, hits: 2, errors: 0, innings: [] },
    liveScorebug: { bases: [true, false, false], outs: 1 },
  },
} as unknown as LeagueScheduledGame;

it('uses paused status for active cards while preserving the inning, outs and scorebug', () => {
  const render = (paused: boolean) =>
    renderToStaticMarkup(h(MemoryRouter, null, h(SlateGames, { games: [game], paused })));
  const paused = render(true);
  expect(paused).toContain('aria-label="Paused · TOP 7 · 1 out · Away at Home"');
  expect(paused).toContain('data-state="paused"');
  expect(paused).toContain('Live game situation');
  expect(paused).not.toContain('data-state="live"');
  const live = render(false);
  expect(live).toContain('aria-label="Live · TOP 7 · 1 out · Away at Home"');
  expect(live).toContain('data-state="live"');
  expect(renderToStaticMarkup(h(LeagueStatus, { state: 'paused' }))).toContain('lucide-pause');
});

it('does not label final games as paused', () => {
  const finalGame = { ...game, status: { ...game.status!, state: 'final' as const } };
  const html = renderToStaticMarkup(
    h(MemoryRouter, null, h(SlateGames, { games: [finalGame], paused: true })),
  );
  expect(html).not.toContain('data-state="paused"');
  expect(html).toContain('Final');
});

it('shows only the team logo for expanded interleague score links', () => {
  const html = renderToStaticMarkup(
    h(
      MemoryRouter,
      null,
      h(TeamLink, {
        team: { ...game.away, logoId: 'away-logo' },
        interleague: true,
        logoOnly: true,
      }),
    ),
  );

  expect(html).toContain('team logo');
  expect(html).toContain('aria-label="Away"');
  expect(html).not.toContain('AWY');
  expect(html).not.toContain('interleague-mark');
});
