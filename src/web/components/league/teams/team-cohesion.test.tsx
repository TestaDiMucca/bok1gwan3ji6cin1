import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { TeamCohesion } from './team-cohesion.tsx';
import { cohesionCopy } from '#copy/en/cohesion';

it('shows a compact, accessible indicator for each cohesion band', () => {
  for (const band of ['strained', 'mixed', 'supportive'] as const) {
    const markup = renderToStaticMarkup(<TeamCohesion band={band} />);
    expect(markup).toContain(`team-cohesion-${band}`);
    expect(markup).toContain(`aria-label="${cohesionCopy[band]}"`);
    expect(markup).toContain('<svg');
  }
});
