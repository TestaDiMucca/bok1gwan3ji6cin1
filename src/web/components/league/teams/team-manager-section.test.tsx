import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import type { TeamManager } from '#models/league/manager';
import { TeamManagerSection } from './team-manager-section.tsx';

vi.mock('#components/portraits/player-portrait', () => ({ PlayerPortrait: () => null }));

it('shows mandatory changes for both season phases', () => {
  const record = {
    games: 1,
    wins: 1,
    losses: 0,
    lineupChanges: 0,
    rotationChanges: 0,
    tacticalMoves: 0,
    substitutions: 0,
    mandatoryChanges: 2,
  };
  const manager = {
    id: 'manager',
    name: 'Manager',
    portrait: {} as TeamManager['portrait'],
    ageLines: 0 as const,
    seasonStats: {
      regular: record,
      postseason: { ...record, mandatoryChanges: 3 },
    },
  };
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <TeamManagerSection manager={manager} />
    </MemoryRouter>,
  );
  expect(markup).toContain('<th scope="row">Mandatory changes</th><td>2</td><td>3</td>');
});
