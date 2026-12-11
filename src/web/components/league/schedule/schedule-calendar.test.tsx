import { LeagueScope } from '#hooks/use-league-scope';
import type { LeagueScheduledGame, LeagueScheduleCalendar } from '#models/league/league';
import { MemoryRouter } from 'react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ScheduleCalendar } from './schedule-calendar.tsx';

vi.mock('#components/portraits/appearance', () => ({ IdentityMark: () => null }));

const team = (id: string) => ({
  id,
  name: id === 'away' ? 'Away Club' : 'Home Club',
  location: id,
  abbreviation: id.toUpperCase(),
});
const lineScore = (runs: number) => ({
  innings: [runs],
  runs,
  hits: 0,
  errors: 0,
});
const game = (id: string, state?: 'warming' | 'live' | 'final'): LeagueScheduledGame => ({
  id,
  slate: 1,
  phase: 'regular',
  scheduledAt: Date.parse('2027-01-02T18:00:00Z'),
  away: team('away'),
  home: team('home'),
  status:
    state === 'final'
      ? {
          state,
          inning: 9,
          batting: 'home',
          away: lineScore(4),
          home: lineScore(3),
        }
      : state === 'live'
        ? {
            state,
            inning: 4,
            batting: 'away',
            away: lineScore(2),
            home: lineScore(1),
          }
        : state === 'warming'
          ? {
              state,
              inning: 1,
              batting: 'away',
              away: lineScore(0),
              home: lineScore(0),
            }
          : undefined,
});

it('shows final scores and warming or live status within scrollable game lists', () => {
  const data: LeagueScheduleCalendar = {
    games: [
      game('final', 'final'),
      game('live', 'live'),
      game('warming', 'warming'),
      ...Array.from({ length: 4 }, (_, index) => game(`scheduled-${index}`)),
    ],
  };
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <LeagueScope.Provider value="test">
        <ScheduleCalendar data={data} timeZone="UTC" />
      </LeagueScope.Provider>
    </MemoryRouter>,
  );

  expect(markup).toContain('4-3');
  expect(markup).toContain('data-state="live"');
  expect(markup).toContain('Warming up');
  expect(markup).toContain('data-state="warming"');
  expect(markup.match(/<li>/g)).toHaveLength(7);
});
