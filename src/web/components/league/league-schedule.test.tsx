import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { LeagueScope } from '#hooks/use-league-scope';
import type { LeagueScheduledGame, LeagueTeamSummary } from '#models/league/league';
import { TeamGames } from './league-schedule.tsx';

vi.mock('#components/portraits/appearance', () => ({ IdentityMark: () => null }));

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
        <TeamGames teamId="home" games={[game]} mode="real-time" final={final} />
      </LeagueScope.Provider>
    </MemoryRouter>,
  );
}

it('links past game-day labels to their box scores', () => {
  expect(renderTeamGames(true)).toContain(
    'href="/leagues/coastal/games/game-3" data-discover="true">Game day 3</a>',
  );
});

it('keeps upcoming game-day labels linked to the schedule', () => {
  expect(renderTeamGames(false)).toContain(
    'href="/leagues/coastal/schedule?slate=3&amp;team=home#slate-3" data-discover="true">Game day 3</a>',
  );
});
