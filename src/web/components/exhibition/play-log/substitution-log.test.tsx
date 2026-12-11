import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { GameSubstitution } from '#models/game-result';
import { SubstitutionLog } from './substitution-log.tsx';

it('shows the recorded reason for ordinary manager substitutions', () => {
  const changes = [
    {
      team: 'home',
      outgoingId: 'starter',
      incomingId: 'reliever',
      position: 'P',
      reason: 'workload',
    },
    {
      team: 'home',
      outgoingId: 'batter',
      incomingId: 'pinch-hitter',
      position: 'PH',
      reason: 'pinchHit',
    },
  ] as const satisfies readonly GameSubstitution[];
  const markup = renderToStaticMarkup(
    createElement(SubstitutionLog, {
      changes,
      names: new Map([
        ['starter', 'Starter'],
        ['reliever', 'Reliever'],
        ['batter', 'Batter'],
        ['pinch-hitter', 'Pinch hitter'],
      ]),
    }),
  );

  expect(markup).toContain('· Workload');
  expect(markup).toContain('· Pinch hit');
});
