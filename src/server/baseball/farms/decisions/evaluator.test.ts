import { expect, it } from 'vitest';
import { evaluateFarmDecision, type FarmDecisionOption } from './evaluator.ts';

function option(overrides: Partial<FarmDecisionOption> = {}): FarmDecisionOption {
  return {
    farmPlayerId: 'farm-player',
    farmSlot: 1,
    farmRole: 'batter',
    farmPosition: 'C',
    farmPositionFit: 2,
    farmHealthy: true,
    farmRested: true,
    farmProjection: 0.6,
    farmTwoWayValueAboveAverage: null,
    farmSample: 130,
    farmValueAboveAverage: 0.12,
    parentPlayerId: 'parent-player',
    parentSlot: 1,
    parentRole: 'batter',
    parentPosition: 'C',
    parentPositionFit: 2,
    parentGamesInjured: 0,
    parentHealthy: true,
    parentOpportunityGames: 20,
    parentBattingPA: 130,
    parentPitchingStarts: 0,
    parentPitchingAppearances: 0,
    parentProjection: 0.5,
    parentTwoWayValueAboveAverage: null,
    parentSample: 130,
    parentValueAboveAverage: -0.12,
    parentSustainedUnderperformance: true,
    ...overrides,
  };
}

const base = {
  cutoff: 'farm-game:earth:2026-06-01:4',
  previousCutoff: 'farm-game:earth:2026-05-31:4',
  previousMeritAt: null,
  now: Date.parse('2026-06-01T20:00:00Z'),
};

it('prioritizes a healthy, rested, position-matched injury replacement without a sample', () => {
  expect(
    evaluateFarmDecision({
      ...base,
      options: [
        option({ parentGamesInjured: 5, farmSample: 0, farmValueAboveAverage: null }),
        option({ parentPlayerId: 'other-injury', parentGamesInjured: 2 }),
      ],
    }),
  ).toMatchObject({ kind: 'callup', parentPlayerId: 'parent-player', farmPlayerId: 'farm-player' });
  expect(
    evaluateFarmDecision({ ...base, options: [option({ farmRested: false })] }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ farmPosition: '1B', farmPositionFit: 0, parentGamesInjured: 5 })],
    }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({
      ...base,
      cutoff: null,
      previousCutoff: null,
      options: [option({ parentGamesInjured: 3, farmSample: 0, farmValueAboveAverage: null })],
    }),
  ).toMatchObject({ kind: 'callup', cutoff: `injury:${base.now}` });
});

it('requires new evidence, a full sample, and a seven-day cooldown for merit moves', () => {
  expect(evaluateFarmDecision({ ...base, options: [option({ farmSample: 119 })] })).toBeUndefined();
  expect(
    evaluateFarmDecision({
      ...base,
      previousCutoff: base.cutoff,
      options: [option()],
    }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({
      ...base,
      previousMeritAt: base.now - 6 * 86_400_000,
      options: [option()],
    }),
  ).toBeUndefined();
  expect(evaluateFarmDecision({ ...base, options: [option()] })).toMatchObject({ kind: 'merit' });
  expect(
    evaluateFarmDecision({
      ...base,
      cutoff: '00000000000000000001:ordinary-game|farm-game',
      previousCutoff: '|farm-game',
      options: [option()],
    }),
  ).toMatchObject({ kind: 'merit' });
});

it('requires sustained underperformance and a meaningful gain with bounded club preferences', () => {
  const marginal = option({ farmProjection: 0.535 });
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ parentSustainedUnderperformance: false })],
    }),
  ).toBeUndefined();
  expect(evaluateFarmDecision({ ...base, options: [marginal] })).toBeUndefined();
  expect(
    evaluateFarmDecision({ ...base, willingness: 1, continuity: 0, options: [marginal] })?.kind,
  ).toBe('merit');
  expect(
    evaluateFarmDecision({ ...base, clubRecord: { wins: 0, losses: 9 }, options: [marginal] }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({ ...base, clubRecord: { wins: 0, losses: 10 }, options: [marginal] })
      ?.kind,
  ).toBe('merit');
  expect(
    evaluateFarmDecision({
      ...base,
      clubRecord: { wins: 10, losses: 0 },
      options: [option({ farmProjection: 0.545 })],
    }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({ ...base, cooldownComplete: false, options: [option()] }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({ ...base, options: [option({ reversalBlocked: true })] }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({
      ...base,
      cooldownComplete: false,
      options: [option({ parentGamesInjured: 2, reversalBlocked: true })],
    })?.kind,
  ).toBe('callup');
});

it('allows reciprocal secondary-position fit and prefers stronger two-way evidence after qualification', () => {
  const exact = option({ farmPlayerId: 'exact' });
  const twoWay = option({
    farmPlayerId: 'two-way',
    farmPosition: 'SS',
    parentPosition: 'C',
    farmPositionFit: 1,
    parentPositionFit: 1,
    farmTwoWayValueAboveAverage: 0.3,
  });
  expect(evaluateFarmDecision({ ...base, options: [exact, twoWay] })).toMatchObject({
    kind: 'merit',
    farmPlayerId: 'two-way',
  });
  expect(
    evaluateFarmDecision({ ...base, options: [option({ farmPositionFit: 0 })] }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ farmSample: 119, farmTwoWayValueAboveAverage: 1 })],
    }),
  ).toBeUndefined();
});

it('replaces a healthy regular with a qualified player when the incumbent lacks opportunity', () => {
  const underused = option({
    farmSlot: 9,
    parentSlot: 4,
    parentBattingPA: 39,
    parentValueAboveAverage: null,
    parentOpportunityGames: 20,
  });
  expect(evaluateFarmDecision({ ...base, options: [underused] })).toMatchObject({
    kind: 'opportunity',
    parentPlayerId: 'parent-player',
  });
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ ...underused, parentOpportunityGames: 19 })],
    }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({ ...base, options: [option({ ...underused, parentBattingPA: 40 })] }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({ ...base, options: [option({ ...underused, parentBattingPA: null })] }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({ ...base, options: [option({ ...underused, parentSlot: 10 })] }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({ ...base, options: [option({ ...underused, parentHealthy: false })] }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({ ...base, options: [option({ ...underused, farmSample: 119 })] }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ ...underused, farmProjection: 0.53 })],
    }),
  ).toBeUndefined();
});

it('uses starts and appearances for pitcher opportunity without crossing rotation and bullpen roles', () => {
  const starter = option({
    farmRole: 'pitcher',
    farmPosition: 'P',
    parentRole: 'pitcher',
    parentPosition: 'P',
    farmSlot: 2,
    parentSlot: 1,
    farmSample: 90,
    parentSample: 0,
    farmValueAboveAverage: 0.08,
    parentValueAboveAverage: null,
    parentPitchingStarts: 1,
    parentOpportunityGames: 20,
  });
  expect(evaluateFarmDecision({ ...base, options: [starter] })).toMatchObject({
    kind: 'opportunity',
  });
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ ...starter, parentPitchingStarts: 2 })],
    }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ ...starter, parentPitchingStarts: null })],
    }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ ...starter, parentPitchingAppearances: null })],
    }),
  ).toMatchObject({ kind: 'opportunity' });
  expect(
    evaluateFarmDecision({ ...base, options: [option({ ...starter, farmSlot: 6 })] }),
  ).toBeUndefined();
  const reliever = {
    ...starter,
    farmSlot: 6,
    parentSlot: 6,
    parentPitchingStarts: 0,
    parentPitchingAppearances: 2,
  };
  expect(evaluateFarmDecision({ ...base, options: [reliever] })).toMatchObject({
    kind: 'opportunity',
  });
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ ...reliever, parentPitchingStarts: null })],
    }),
  ).toMatchObject({ kind: 'opportunity' });
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ ...reliever, parentPitchingAppearances: null })],
    }),
  ).toBeUndefined();
  expect(
    evaluateFarmDecision({
      ...base,
      options: [option({ ...reliever, parentPitchingAppearances: 3 })],
    }),
  ).toBeUndefined();
});
