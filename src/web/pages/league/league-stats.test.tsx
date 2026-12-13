import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { LeagueScope } from '#hooks/use-league-scope';
import { LeadersContent, fullStatsHref } from './league-stats.tsx';

vi.mock('#components/portraits/appearance', () => ({
  IdentityMark: () => null,
  PortraitAppearance: () => null,
}));

it('preserves the league, season and selected discipline in the full stats link', () => {
  expect(fullStatsHref('coastal', '4', 'batting')).toBe(
    '/stats?league=coastal&timeframe=season&discipline=hitting&season=4',
  );
  expect(fullStatsHref('coastal', '4', 'pitching')).toBe(
    '/stats?league=coastal&timeframe=season&discipline=pitching&season=4',
  );
  expect(fullStatsHref(undefined, null, 'batting')).toBe(
    '/stats?league=continental&timeframe=season&discipline=hitting',
  );
});

it('shows Full stats and labels the hitting tab consistently', () => {
  const markup = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: ['/leagues/coastal/leaders?season=4'] },
      createElement(
        LeagueScope.Provider,
        { value: 'coastal' },
        createElement(LeadersContent, { divisions: [], switchingSeason: false }),
      ),
    ),
  );
  expect(markup).toContain(
    'href="/stats?league=coastal&amp;timeframe=season&amp;discipline=hitting&amp;season=4"',
  );
  expect(markup).toContain('>Full stats</a>');
  expect(markup).toContain('>Hitting</button>');
});
