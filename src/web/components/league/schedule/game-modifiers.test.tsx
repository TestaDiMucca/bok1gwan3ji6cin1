import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { SlateGames } from '../league-schedule.tsx';
import type { LeagueScheduledGame } from '#models/league/league';

const state = vi.hoisted(() => ({ admin: false }));
vi.mock('#components/management/session', () => ({
  useOptionalEditorSession: () =>
    state.admin ? { account: { role: 'admin', mustChange: false }, canEditWorld: true } : null,
}));
vi.mock('#hooks/use-polling-read', () => ({
  usePollingRead: () => ({
    result: {
      status: 'ready',
      value: {
        live: { version: 1, kind: 'blowout', effects: {} },
        final: { version: 1, kind: 'blowout', effects: {} },
      },
    },
  }),
}));
vi.mock('#components/portraits/appearance', () => ({ IdentityMark: () => null }));

it('shows game modifier badges only on live cards for admins', () => {
  const side = { id: 'team', name: 'Team', abbreviation: 'TM', location: 'City' };
  const score = {
    inning: 1,
    batting: 'away',
    away: { runs: 0, hits: 0, errors: 0, innings: [] },
    home: { runs: 0, hits: 0, errors: 0, innings: [] },
  };
  const games = ['live', 'final'].map((id) => ({
    id,
    slate: 1,
    phase: 'regular',
    away: side,
    home: side,
    status: { ...score, state: id },
  })) as unknown as LeagueScheduledGame[];
  const render = () =>
    renderToStaticMarkup(
      <MemoryRouter>
        <SlateGames games={games} />
      </MemoryRouter>,
    );
  expect(render()).not.toContain('modifier-badge');
  state.admin = true;
  const html = render();
  expect(html.match(/class="modifier-badge"/g)).toHaveLength(1);
  state.admin = false;
});
