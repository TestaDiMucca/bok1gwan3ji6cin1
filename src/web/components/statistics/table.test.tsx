import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import type { StatsQuery, StatsResponse } from '#models/statistics';
import { parseStatsQuery } from '#server/baseball/statistics/query';
import { StatisticsTable } from './table.tsx';

vi.mock('#components/players/player-preview', () => ({ PlayerPreview: () => null }));
vi.mock('./affiliations.tsx', () => ({ StatsAffiliations: () => null }));

it('shows extra pitching milestone columns and stored values in the main stats table', () => {
  const query: StatsQuery = parseStatsQuery({ view: 'players', discipline: 'pitching' });
  const data: StatsResponse = {
    status: 'ready',
    view: 'players',
    query,
    metadata: { leagues: [], teams: [], seasons: [] },
    resolvedSeasons: [],
    revision: 1,
    total: 1,
    rows: [
      {
        kind: 'player',
        id: 'pitcher',
        name: 'Test Pitcher',
        rank: 1,
        values: { cg: 2, sho: 1, nh: 3, pg: null },
        affiliations: [],
        player: { id: 'pitcher', name: 'Test Pitcher', positions: ['P'] },
      },
    ],
  };
  const render = (extra: boolean) =>
    renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(StatisticsTable, { data, query, update: () => {}, extra }),
      ),
    );

  const extended = render(true);
  expect(extended).toContain('<abbr title="Shutouts">SHO</abbr>');
  expect(extended).toContain('<abbr title="No-hitters">NH</abbr>');
  expect(extended).toContain('<abbr title="Perfect games">PG</abbr>');
  expect(extended).toMatch(/<td>2<\/td><td>1<\/td><td>3<\/td><td>–<\/td><\/tr>/);
  expect(render(false)).not.toContain('<abbr title="Shutouts">SHO</abbr>');
});
