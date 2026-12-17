import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { LeagueScope } from '#hooks/use-league-scope';
import type { LeagueScheduledGame, LeagueTeamSummary } from '#models/league/league';
import { TeamGames, TeamLink } from './league-schedule.tsx';

vi.mock('#components/portraits/appearance', () => ({
  IdentityMark: ({ identity }: { identity: { logoId?: string | null; primaryColor?: string } }) => (
    <svg data-logo={identity.logoId ?? 'default'} data-color={identity.primaryColor} />
  ),
}));

const away: LeagueTeamSummary = {
  id: 'away',
  name: 'Away',
  location: 'Away',
  abbreviation: 'AWY',
};
const home: LeagueTeamSummary = {
  id: 'home',
  name: 'Home',
  location: 'Home',
  abbreviation: 'HME',
};
const game: LeagueScheduledGame = {
  id: 'game-3',
  slate: 3,
  phase: 'regular',
  away,
  home,
  status: {
    state: 'final',
    inning: 9,
    batting: 'away',
    away: { innings: [1], runs: 1, hits: 2, errors: 0 },
    home: { innings: [2], runs: 2, hits: 3, errors: 0 },
  },
};

function renderTeamGames(final: boolean) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <LeagueScope.Provider value="coastal">
        <TeamGames
          teamId="home"
          games={[final ? game : { ...game, status: undefined }]}
          mode="real-time"
          final={final}
        />
      </LeagueScope.Provider>
    </MemoryRouter>,
  );
}

it('links past game-day labels to their box scores', () => {
  expect(renderTeamGames(true)).toContain(
    'href="/leagues/coastal/games/game-3" data-discover="true">Game day 3</a>',
  );
});

it('links upcoming game-day labels to the game preview', () => {
  expect(renderTeamGames(false)).toContain(
    'href="/leagues/coastal/games/game-3" data-discover="true">Game day 3</a>',
  );
});

it('renders the shared default club mark beside the team name and in logo-only scores', () => {
  const render = (logoOnly: boolean) =>
    renderToStaticMarkup(
      <MemoryRouter>
        <LeagueScope.Provider value="coastal">
          <TeamLink team={{ ...away, primaryColor: '#123456' }} logoOnly={logoOnly} />
        </LeagueScope.Provider>
      </MemoryRouter>,
    );

  expect(render(false)).toContain('data-logo="default"');
  expect(render(false)).toContain('data-color="#123456"');
  expect(render(false)).toContain('>Away</a>');
  expect(render(true)).toContain('data-logo="default"');
  expect(render(true)).toContain('aria-label="Away"');
});

it('keeps custom club artwork in the same score link', () => {
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <LeagueScope.Provider value="coastal">
        <TeamLink team={{ ...home, logoId: 'custom-logo' }} />
      </LeagueScope.Provider>
    </MemoryRouter>,
  );

  expect(markup).toContain('data-logo="custom-logo"');
});
