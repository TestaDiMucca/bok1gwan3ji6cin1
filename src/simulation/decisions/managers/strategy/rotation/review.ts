import type { PitchingAppearance } from '#models/game-result';
import type { FrozenManagerStrategy, ManagerWorkingPlan } from '#models/league/manager-strategy';
import { observePitchers, pitcherValue, rotationPatience, supportedPitcher } from './evidence.ts';

export function reviewRotation(
  strategy: FrozenManagerStrategy,
  appearances: readonly PitchingAppearance[],
  injured: readonly string[],
  countsStats: boolean,
) {
  const plan = strategy.plan,
    tuning = strategy.policy.tuning.rotation;
  if (!tuning) return { plan, performanceChanges: 0 };
  const evidence = countsStats
    ? observePitchers(plan.pitchingEvidence ?? {}, appearances, tuning.recentStarts)
    : plan.pitchingEvidence;
  const review = {
    ...strategy,
    injuredPitchers: injured,
    plan: { ...plan, pitchingEvidence: evidence },
  };
  let rotation = [...plan.rotation],
    performanceChanges = 0;
  const unavailable = new Set(injured);
  rotation.sort((a, b) => Number(unavailable.has(a)) - Number(unavailable.has(b)));
  if (
    countsStats &&
    plan.completedGames - (plan.rotationChangedAt ?? -Infinity) >=
      rotationPatience(strategy).cooldown
  ) {
    const changed = meritSwap(rotation, review);
    if (changed) {
      rotation = changed;
      performanceChanges = 1;
    }
  }
  const planned = strategy.pitchingPlan;
  const actual = new Set(
    appearances
      .filter(
        (line) =>
          line.pitches > 0 &&
          (line.started || planned?.rotationParticipants.includes(line.playerId)),
      )
      .map((line) => line.playerId),
  );
  const nextDue = [
    ...plan.nextDue.filter((id) => !actual.has(id)),
    ...plan.nextDue.filter((id) => actual.has(id)),
  ];

  const deferred = { ...plan.deferredStarts };
  for (const id of actual) delete deferred[id];
  if (planned?.dueId && !actual.has(planned.dueId))
    deferred[planned.dueId] = (deferred[planned.dueId] ?? 0) + 1;
  const next: ManagerWorkingPlan = {
    ...plan,
    rotation,
    nextDue,
    pitchingEvidence: evidence,
    deferredStarts: deferred,
    rotationChangedAt: performanceChanges ? plan.completedGames + 1 : plan.rotationChangedAt,
  };
  return { plan: next, performanceChanges };
}
function meritSwap(rotation: readonly string[], strategy: FrozenManagerStrategy) {
  const tuning = strategy.policy.tuning.rotation!;
  let best = -Infinity,
    at = -1;
  for (let index = 0; index < rotation.length - 1; index++) {
    const incumbent = rotation[index],
      candidate = rotation[index + 1];
    if (!meritEligible(incumbent, strategy) || !meritEligible(candidate, strategy)) continue;
    const projectedGain =
      (strategy.pitcherQuality?.[candidate] ?? tuning.baselineOutRate) -
      (strategy.pitcherQuality?.[incumbent] ?? tuning.baselineOutRate);
    const gain = pitcherValue(candidate, strategy) - pitcherValue(incumbent, strategy);
    const corroborated = Math.sign(projectedGain) === Math.sign(gain);
    const margin =
      tuning.qualityGain *
      (1 +
        (corroborated ? -1 : 1) *
          strategy.traits.adaptability *
          strategy.policy.tuning.adaptabilityEffect);
    if (gain > margin && gain > best) {
      best = gain;
      at = index;
    }
  }
  if (at < 0) return undefined;
  const output = [...rotation];
  [output[at], output[at + 1]] = [output[at + 1], output[at]];
  return output;
}

function meritEligible(id: string, strategy: FrozenManagerStrategy) {
  return !strategy.injuredPitchers?.includes(id) && supportedPitcher(id, strategy);
}
