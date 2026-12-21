import { expect, it } from 'vitest';
import type { ScoutingEvaluation } from '#server/baseball/league/scouting/valuation';
import { rankAward, type AwardCandidate } from './ranking.ts';

function candidate(
  id: string,
  total: number,
  rookie: AwardCandidate['rookie'] = 'eligible',
): AwardCandidate {
  const evaluation = {
    playerId: id,
    public: {
      total: { status: 'ready' },
      batting: { status: 'ready' },
      pitching: { status: 'ready' },
      fielding: { status: 'unavailable' },
    },
    private: {
      version: 'v1',
      totalWAR: total,
      battingWAR: total,
      pitchingWAR: 0,
      fieldingWAR: null,
    },
  } as ScoutingEvaluation;
  return { evaluation, rookie };
}

it('uses qualified numeric components, stable ties and explicit rookie eligibility', () => {
  const players = [
    candidate('z', 4),
    candidate('a', 4, 'unknown'),
    candidate('b', 3, 'ineligible'),
  ];
  expect(rankAward('mvp', players)).toMatchObject({ playerId: 'a', score: 4 });
  expect(rankAward('rookie', players)).toMatchObject({ playerId: 'z' });
  expect(rankAward('opalGlove', players)).toMatchObject({ reason: expect.any(String) });
});

it('compares only matching versions of qualified prior reports', () => {
  const a = candidate('a', 5);
  const b = candidate('b', 4);
  a.previous = candidate('a', 1).evaluation;
  b.previous = {
    ...candidate('b', 0).evaluation,
    private: { ...b.evaluation.private, version: 'old', totalWAR: 0 },
  };
  expect(rankAward('mostImproved', [b, a])).toMatchObject({ playerId: 'a', score: 4 });
  expect(rankAward('mostImproved', [candidate('new', 9)])).toMatchObject({
    reason: expect.any(String),
  });
  a.previous = candidate('a', 6).evaluation;
  expect(rankAward('mostImproved', [a])).toMatchObject({ reason: expect.any(String) });
});
