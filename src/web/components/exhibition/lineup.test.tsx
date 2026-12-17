import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { managerStrategyTuning } from '#data/simulation/managers/strategy';
import { neutralManagerTraits } from '#models/league/manager';
import type { FrozenManagerStrategy } from '#models/league/manager-strategy';
import { exhibitionFixture } from '#fixtures/exhibition';
import { Lineup } from './lineup.tsx';

it('shows the frozen pitching plan and its recorded reason', () => {
  const managerStrategy: FrozenManagerStrategy = {
    policy: {
      version: 1,
      tuning: managerStrategyTuning,
      minimumPA: 0,
      recentPA: 0,
      cooldownGames: 0,
      evaluationWeight: 0,
      evaluationUncertainty: 0,
      orderThreshold: 0,
      performanceThreshold: 0,
      changeThreshold: 0,
      maxOrderPasses: 0,
      reversalMargin: 0,
    },
    managerId: null,
    managerRevision: 0,
    traits: neutralManagerTraits,
    plan: {
      version: 1,
      baseline: '[]',
      managerId: null,
      managerRevision: 0,
      completedGames: 0,
      lineup: [],
      rotation: [],
      nextDue: [],
      changedAt: {},
    },
    pitchingPlan: {
      version: 1,
      kind: 'alternative',
      dueId: 'due-pitcher',
      starterId: 'alternative-pitcher',
      reason: 'rest',
      reliefOrder: [],
      rotationParticipants: ['alternative-pitcher'],
    },
  };
  const markup = renderToStaticMarkup(
    createElement(Lineup, {
      team: { ...exhibitionFixture.away, managerStrategy },
      side: 'away',
    }),
  );

  expect(markup).toContain('Pitching plan: <strong>Alternative starter</strong> · Rest');
});

it('shows EH for continuous-order hitters who are outside the fielding assignments', () => {
  const { away } = exhibitionFixture;
  const team = {
    ...away,
    assignments: {
      battingOrder: away.lineup.map(({ id }) => id),
      fielders: {
        ...Object.fromEntries(
          away.lineup
            .filter(({ position }) => position !== 'DH')
            .map(({ id, position }) => [position, id]),
        ),
        P: away.startingPitcher.id,
      },
      continuousOrder: true as const,
    },
  };
  const markup = renderToStaticMarkup(createElement(Lineup, { team, side: 'away' }));
  expect(markup).toContain('class="position">EH</span>');
});
