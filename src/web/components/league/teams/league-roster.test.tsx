import { MemoryRouter } from 'react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { RosterMoveMetadata, TemporaryEvent } from '#models/temporary-event';
import { RosterMovement } from './league-roster.tsx';
import { TooltipScope } from '#components/ui/menu-controls';

vi.mock('#components/portraits/appearance', () => ({ PlayerThumbnail: () => null }));

it('renders an accessible move arrow only in the destination roster section', () => {
  const events: TemporaryEvent[] = [
    {
      eventType: 'roster-move',
      metadata: {
        direction: 'up',
        fromSection: 'bench',
        toSection: 'lineup',
        move: 'lineupPromotion',
      },
      createdAt: 1,
      expiresAt: 2,
    },
  ];
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <TooltipScope>
        <RosterMovement events={events} section="lineup" />
      </TooltipScope>
    </MemoryRouter>,
  );
  expect(markup).toContain('aria-label="Promoted to lineup"');
  expect(markup).toContain('league-roster-move-up');
  expect(renderToStaticMarkup(<RosterMovement events={events} section="bench" />)).toBe('');
});

it('renders an accessible arrow for a player promoted in the manager working order', () => {
  const movement: RosterMoveMetadata = {
    direction: 'up',
    fromSection: 'rotation',
    toSection: 'rotation',
    move: 'rotationUp',
  };
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <TooltipScope>
        <RosterMovement events={undefined} movement={movement} section="rotation" />
      </TooltipScope>
    </MemoryRouter>,
  );
  expect(markup).toContain('aria-label="Moved up rotation"');
  expect(markup).toContain('league-roster-move-up');
});

it('renders an accessible down arrow for a player moved down in the manager working order', () => {
  const movement: RosterMoveMetadata = {
    direction: 'down',
    fromSection: 'rotation',
    toSection: 'rotation',
    move: 'rotationDown',
  };
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <TooltipScope>
        <RosterMovement events={undefined} movement={movement} section="rotation" />
      </TooltipScope>
    </MemoryRouter>,
  );
  expect(markup).toContain('aria-label="Moved down rotation"');
  expect(markup).toContain('league-roster-move-down');
});
