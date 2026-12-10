import { battingProjection } from '#simulation/decisions/managers/pregame-lineup';
import type { LineupPlayer } from '#models/exhibition';
import type { LineupBattingStats } from '#simulation/models/lineup-policy';
import type { StrategyPolicy } from '#models/league/manager-strategy';
import { randomFor } from '#helpers/generation/selection';

export interface BattingEstimate {
  readonly onBase: number;
  readonly slugging: number;
}
export function evaluateBatter(
  player: LineupPlayer,
  policy: StrategyPolicy,
  sample?: LineupBattingStats,
  observation = '',
): BattingEstimate {
  const expected = battingProjection(player);
  const error =
    (randomFor(951, `${observation}/${player.id}/evaluation-v1`)() * 2 - 1) *
    policy.evaluationUncertainty;
  const prior = { onBase: expected.onBase + error, slugging: expected.slugging + error };
  if (
    !sample ||
    sample.plateAppearances < policy.minimumPA ||
    !Number.isFinite(sample.onBase) ||
    !Number.isFinite(sample.slugging)
  )
    return prior;
  const weight =
    (policy.evaluationWeight * sample.plateAppearances) /
    (sample.plateAppearances + policy.minimumPA);
  return {
    onBase: prior.onBase + (sample.onBase - prior.onBase) * weight,
    slugging: prior.slugging + (sample.slugging - prior.slugging) * weight,
  };
}
export function evidenceReady(
  id: string,
  plateAppearances: number,
  policy: StrategyPolicy,
  games: number,
  changedAt: Readonly<Record<string, number>>,
): boolean {
  return (
    plateAppearances >= policy.minimumPA &&
    games - (changedAt[id] ?? -Infinity) >= policy.cooldownGames
  );
}
