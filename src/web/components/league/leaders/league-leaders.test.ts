import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import type { PlayerSeasonStats } from '#models/league/league-stats';
import { LeagueLeaders } from './league-leaders.tsx';

vi.mock('#components/portraits/appearance', () => ({ IdentityMark: () => null }));

it('shows at-bats and baseball-formatted innings beside ranked values', () => {
  const player = {
    id: 'player',
    name: 'Test Player',
    position: 'CF',
    team: { id: 'club', name: 'Test Club', abbreviation: 'TST' },
    batting: {
      games: 1,
      plateAppearances: 8,
      atBats: 7,
      hits: 3,
      homeRuns: 2,
      runsBattedIn: 4,
      walks: 1,
      hitByPitch: 0,
      sacrificeFlies: 0,
      totalBases: 9,
      stolenBases: 0,
    },
    pitching: { outs: 5, earnedRuns: 1, hits: 2, walks: 1, strikeouts: 3 },
  } as PlayerSeasonStats;
  const render = (discipline: 'batting' | 'pitching') =>
    renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(LeagueLeaders, {
          players: [player],
          clubGames: new Map(),
          discipline,
          teamRows: false,
        }),
      ),
    );
  const table = (html: string, label: string) =>
    html.match(new RegExp(`<table[^>]*aria-label="${label}"[\\s\\S]*?</table>`))?.[0] ?? '';
  expect(table(render('batting'), 'Home runs')).toMatch(/<td>CF<\/td><td>7<\/td><td>2<\/td>/);
  expect(table(render('pitching'), 'Earned run average')).toMatch(/<td>1\.2<\/td><td>5\.40<\/td>/);
  expect(
    table(render('pitching'), 'Innings pitched').match(/title="Innings pitched"/g),
  ).toHaveLength(1);
});

it('shows full team names in team-stat leader tables', () => {
  const player = {
    id: 'player',
    name: 'Test Player',
    team: { id: 'club', name: 'Full Team Name', abbreviation: 'FTN' },
    batting: {
      games: 1,
      plateAppearances: 8,
      atBats: 7,
      hits: 3,
      homeRuns: 2,
      runsBattedIn: 4,
      walks: 1,
      hitByPitch: 0,
      sacrificeFlies: 0,
      totalBases: 9,
      stolenBases: 0,
    },
    pitching: null,
  } as PlayerSeasonStats;
  const html = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(LeagueLeaders, {
        players: [player],
        clubGames: new Map(),
        discipline: 'batting',
        teamRows: true,
      }),
    ),
  );

  expect(html).toContain('>Full Team Name</a>');
  expect(html).not.toContain('>FTN</a>');
});
