import type { AwardCategory } from '#models/awards';
import type { ScoutingEvaluation } from '#server/baseball/league/scouting/valuation';
import { scoutingValuation } from '#data/scouting/valuation';

export type RookieState = 'eligible' | 'ineligible' | 'unknown';
export interface AwardCandidate {
  evaluation: ScoutingEvaluation;
  rookie: RookieState;
  previous?: ScoutingEvaluation;
}
export interface AwardChoice {
  category: AwardCategory;
  playerId?: string;
  score?: number;
  reason?: string;
  gameIds?: string[];
}

function score(
  e: ScoutingEvaluation | undefined,
  component: 'total' | 'batting' | 'pitching' | 'fielding',
) {
  if (!e || e.public[component].status !== 'ready') return undefined;
  const value =
    e.private[(component + 'WAR') as 'totalWAR' | 'battingWAR' | 'pitchingWAR' | 'fieldingWAR'];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function rankAward(
  category: AwardCategory,
  candidates: readonly AwardCandidate[],
): AwardChoice {
  const ranked: { playerId: string; score: number }[] = [];
  for (const { evaluation, rookie, previous } of candidates) {
    if (category === 'rookie' && rookie !== 'eligible') continue;
    const component =
      category === 'pearlPitch'
        ? 'pitching'
        : category === 'diamondBat'
          ? 'batting'
          : category === 'opalGlove'
            ? 'fielding'
            : 'total';
    let value = score(evaluation, component);
    if (category === 'mostImproved') {
      const prior = score(previous, 'total');
      if (prior === undefined || previous?.private.version !== evaluation.private.version) continue;
      value = value === undefined ? undefined : value - prior;
      if (value === undefined || value <= 0) continue;
    }
    if (value !== undefined) ranked.push({ playerId: evaluation.playerId, score: value });
  }
  const precision = scoutingValuation.tiePrecision;
  ranked.sort(
    (a, b) =>
      Math.round(b.score * precision) - Math.round(a.score * precision) ||
      a.playerId.localeCompare(b.playerId),
  );
  return ranked[0]
    ? { category, ...ranked[0] }
    : { category, reason: 'No eligible player with complete evidence.' };
}
