import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PlayerStatusIcons } from './player-status.tsx';

it('shows accessible injury and farm icons together without visible status text', () => {
  const html = renderToStaticMarkup(
    <PlayerStatusIcons
      player={{
        onInjuredList: true,
        suspended: true,
        team: { id: 'team', name: 'Team', assignmentStatus: 'farm' },
      }}
    />,
  );
  expect(html).toContain('aria-label="Injured List"');
  expect(html).toContain('aria-label="Farm assignment"');
  expect(html).toContain('aria-label="Suspended"');
  expect(html).toContain('lucide-wheat');
  expect(renderToStaticMarkup(<PlayerStatusIcons player={{}} />)).toBe('');
  expect(
    renderToStaticMarkup(
      <PlayerStatusIcons
        player={{ team: { id: 'team', name: 'Team', assignmentStatus: 'reserve' } }}
      />,
    ),
  ).toContain('aria-label="Organization reserve"');
});
