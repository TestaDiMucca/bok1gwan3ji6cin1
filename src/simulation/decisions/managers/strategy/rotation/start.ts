import type { AvailablePitcher } from '#models/exhibition';
import type { FrozenManagerStrategy, PitchingPlan } from '#models/league/manager-strategy';
import type { StaffTuning } from '#simulation/models/manager-policy';
import { workloadBudget, mayReplacePitcher, type Outing } from '#simulation/decisions/workload';
import { pitcherValue, supportedPitcher } from './evidence.ts';

export interface StartCandidate {
  readonly pitcher: AvailablePitcher;
  readonly rotation: boolean;
  readonly rested: boolean;
}
export function chooseStart(
  strategy: FrozenManagerStrategy,
  candidates: readonly StartCandidate[],
  staff: StaffTuning,
) {
  const available = candidates.filter(
    (candidate) => !strategy.injuredPitchers?.includes(candidate.pitcher.id),
  );
  const dueId = strategy.plan.nextDue[0] ?? null;
  const due = available.find((candidate) => candidate.pitcher.id === dueId);
  const ordered = strategy.plan.nextDue.flatMap((id) =>
    available.filter((candidate) => candidate.pitcher.id === id),
  );
  const rested = ordered.filter((candidate) => startReady(candidate, staff, strategy));
  const alternative = rested
    .filter((candidate) => candidate.pitcher.id !== dueId)
    .sort(
      (a, b) =>
        strategy.plan.rotation.indexOf(a.pitcher.id) - strategy.plan.rotation.indexOf(b.pitcher.id),
    )[0];
  const concern = performanceConcern(strategy, dueId, alternative?.pitcher.id);
  if (due && startReady(due, staff, strategy) && !concern)
    return planned(due.pitcher, dueId, 'rotation', 'due', [], [due.pitcher.id]);
  const reason = strategy.injuredPitchers?.includes(dueId ?? '')
    ? 'injury'
    : concern
      ? 'performance'
      : 'rest';
  const selected = rested[0]?.pitcher.id === dueId ? alternative : rested[0];
  if (selected)
    return planned(selected.pitcher, dueId, 'alternative', reason, [], [selected.pitcher.id]);
  return reliefPlan(strategy, available, staff, dueId, reason);
}
function reliefPlan(
  strategy: FrozenManagerStrategy,
  candidates: readonly StartCandidate[],
  staff: StaffTuning,
  dueId: string | null,
  reason: PitchingPlan['reason'],
) {
  const tuning = strategy.policy.tuning.rotation!;
  const relief = candidates
    .filter(
      (candidate) =>
        !candidate.rotation &&
        candidate.rested &&
        (candidate.pitcher.recentPitches ?? 0) <= tuning.maximumBullpenRecent,
    )
    .sort(
      (a, b) =>
        bullpenValue(b.pitcher, strategy, staff) - bullpenValue(a.pitcher, strategy, staff) ||
        a.pitcher.id.localeCompare(b.pitcher.id),
    );
  const bulk = relief.find((candidate) => candidate.pitcher.workloadRole === 'long');
  const opener = bulk && relief.find((candidate) => candidate.pitcher.workloadRole === 'short');
  if (bulk && opener)
    return planned(
      opener.pitcher,
      dueId,
      'opener',
      reason,
      [
        bulk.pitcher.id,
        ...relief.filter((c) => c !== bulk && c !== opener).map((c) => c.pitcher.id),
      ],
      [],
      tuning.openerPitches,
    );
  if (relief.length >= 2)
    return planned(
      relief[0].pitcher,
      dueId,
      'bullpen',
      reason,
      relief.slice(1).map((c) => c.pitcher.id),
      [],
      tuning.bullpenPitches,
    );
  return undefined;
}
function startReady(
  candidate: StartCandidate,
  staff: StaffTuning,
  strategy: FrozenManagerStrategy,
) {
  const budget = workloadBudget(candidate.pitcher, staff);
  const fresh = workloadBudget({ ...candidate.pitcher, recentPitches: 0 }, staff);
  return (
    candidate.rested && budget >= fresh * strategy.policy.tuning.rotation!.minimumBudgetFraction
  );
}
function performanceConcern(
  strategy: FrozenManagerStrategy,
  due: string | null,
  alternative: string | undefined,
) {
  if (!due || !alternative) return false;
  const tuning = strategy.policy.tuning.rotation!;
  return (
    (strategy.plan.deferredStarts?.[due] ?? 0) < tuning.maximumDeferrals &&
    supportedPitcher(due, strategy) &&
    supportedPitcher(alternative, strategy) &&
    pitcherValue(alternative, strategy) - pitcherValue(due, strategy) > tuning.qualityGain
  );
}
function bullpenValue(
  pitcher: AvailablePitcher,
  strategy: FrozenManagerStrategy,
  staff: StaffTuning,
) {
  return (
    pitcherValue(pitcher.id, strategy) +
    (strategy.traits.staffManagement *
      strategy.policy.tuning.rotation!.staffQualityEffect *
      workloadBudget(pitcher, staff)) /
      strategy.policy.tuning.rotation!.coveragePitchScale -
    (pitcher.recentPitches ?? 0) * strategy.policy.tuning.rotation!.recentUseWeight
  );
}
function planned(
  starter: AvailablePitcher,
  dueId: string | null,
  kind: PitchingPlan['kind'],
  reason: PitchingPlan['reason'],
  reliefOrder: readonly string[],
  rotationParticipants: readonly string[],
  openerBudget?: number,
) {
  return {
    starter,
    plan: {
      version: 1 as const,
      kind,
      dueId,
      starterId: starter.id,
      reason,
      reliefOrder,
      rotationParticipants,
      openerBudget,
    },
  };
}

/** A planned opener leaves only at a legal replacement boundary; unused arms remain available. */
export function plannedReliever(
  plan: PitchingPlan | undefined,
  current: string,
  outing: Outing,
  available: readonly AvailablePitcher[],
) {
  if (!plan || current !== plan.starterId || !plan.openerBudget || !mayReplacePitcher(outing))
    return undefined;
  if (outing.pitches < plan.openerBudget && !outing.endedHalf) return undefined;
  return plan.reliefOrder.flatMap((id) => available.filter((pitcher) => pitcher.id === id))[0];
}
