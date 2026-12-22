import { expect, it } from 'vitest';
import { standardV26 } from '#data/simulation/profiles/slice1/standard-v26';
import { neutralManagerTraits } from '#models/league/manager';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { managerStrategyTuning } from '#data/simulation/managers/strategy';
import { strategyPolicy } from '#simulation/decisions/managers/strategy/policy';
import type { ExhibitionTeam } from '#models/exhibition';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { referenceZone } from '#simulation/decisions/umpires/calls';
import { simulateGame } from './game.ts';

it('ignores manager Hothead when quirks are disabled', () => {
  const manager = (team: ExhibitionTeam): ExhibitionTeam => ({
    ...team,
    managerQuirks: [{ key: 'hothead', strength: 1 }],
    managerQuirkTuning: { hothead: { managerEjectionChance: 1 } },
    managerStrategy: {
      managerId: team.id + '-manager',
      managerRevision: 0,
      traits: neutralManagerTraits,
      policy: strategyPolicy(standardV8.lineup, managerStrategyTuning),
      plan: {
        version: 1,
        baseline: 'test',
        managerId: team.id + '-manager',
        managerRevision: 0,
        completedGames: 0,
        lineup: [],
        rotation: [],
        nextDue: [],
        changedAt: {},
      },
    } as NonNullable<ExhibitionTeam['managerStrategy']>,
  });
  const fixture = {
    ...exhibitionFixture,
    rules: { ...exhibitionFixture.rules, regulationInnings: 1 },
    away: manager(exhibitionFixture.away),
    home: manager(exhibitionFixture.home),
    umpire: {
      version: 1 as const,
      crewId: 'test',
      chief: 'Test',
      zone: referenceZone,
      accuracy: 1,
      priorScore: null,
      comparablePitches: 0,
    },
  };
  const tuning = {
    ...standardV26,
    umpire: { ...standardV26.umpire, argumentEdgeWidth: 2, argumentChance: 1, ejectionChance: 1 },
  };
  const play = (quirks: boolean) =>
    simulateGame(
      {
        ...fixture,
        differentiation: { quirks, modifiers: false },
      },
      exhibitionPitching,
      tuning,
      9,
    );
  expect(play(false).umpireArguments).toEqual([]);
  expect(play(true).umpireArguments?.some((entry) => entry.actor === 'manager')).toBe(true);
});
