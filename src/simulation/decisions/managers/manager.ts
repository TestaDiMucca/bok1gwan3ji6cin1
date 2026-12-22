import type { AvailablePitcher, GamePitcher, LineupPlayer, Position } from '#models/exhibition';
import type { SubstitutionReason } from '#models/game-result';
import type { ManagerPolicy, StaffTuning } from '#simulation/models/manager-policy';
import type { GameState } from '#simulation/rules/game-flow';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import {
  effectiveWorkload,
  mayReplacePitcher,
  pitcherExposure,
  type Outing,
} from '#simulation/decisions/workload';

export function chooseRelief(
  candidates: readonly AvailablePitcher[],
  inning: number,
  innings: number,
  margin: number,
  tuning: StaffTuning,
) {
  const bulk = inning <= innings - 4 || Math.abs(margin) >= 5;
  const score = (arm: AvailablePitcher) => {
    const role = arm.workloadRole;
    const fit = bulk ? role === 'long' : role === 'short';
    return (
      Number(fit) +
      0.22 * boundedRating(arm.pitchingProfile?.command) +
      0.13 * boundedRating(arm.pitchingProfile?.whiff) -
      (tuning.manager.preservation * (arm.recentPitches ?? 0)) / 15 -
      Number(role === 'starter')
    );
  };
  return [...candidates].sort((a, b) => score(b) - score(a))[0];
}

export function hookReason(
  pitcher: GamePitcher & Partial<AvailablePitcher>,
  outing: Outing,
  leverage: boolean,
  available: number,
  tuning: StaffTuning,
): SubstitutionReason | undefined {
  if (available === 0 || !mayReplacePitcher(outing)) return undefined;
  const policy = tuning.manager;
  const fatigue =
    pitcherExposure(pitcher, effectiveWorkload(outing), tuning).fatigue * policy.fatigue;
  const poorCommand =
    outing.misses.length >= 8
      ? Math.max(0, outing.misses.filter(Boolean).length / outing.misses.length - 0.35)
      : 0;
  const command = poorCommand * policy.command;
  const exposure = Math.min(1, Math.max(0, (outing.batters - 17) / 9)) * policy.exposure;
  const urgency = leverage ? policy.leverage : 0;
  const preservation = policy.preservation / available;
  if (fatigue + command + exposure + urgency - preservation < policy.hookThreshold)
    return undefined;
  return command > fatigue ? 'command' : 'workload';
}

export function bestBench(
  bench: readonly LineupPlayer[],
  position: Position,
  value: (player: LineupPlayer) => number,
) {
  return bench
    .filter((player) => canCover(player, position) && (position === 'C' || !canCover(player, 'C')))
    .sort((a, b) => value(b) - value(a))[0];
}

export function tacticalWindow(state: GameState, innings: number) {
  return state.inning >= Math.max(1, innings - 2);
}

export function scoringOpportunity(state: GameState, deficit: number) {
  return (
    deficit >= 0 &&
    deficit <= state.bases.filter(Boolean).length + 1 &&
    (Boolean(state.bases[1] || state.bases[2]) || deficit === 1)
  );
}

export function battingValue(player: LineupPlayer) {
  if (player.position === 'P' && player.twoWay?.role !== 'batter') return -0.9;
  const value =
    0.75 * boundedRating(player.battingProfile?.contact) +
    0.2 * boundedRating(player.battingProfile?.power) +
    0.05 * boundedRating(player.traits?.reads);
  if (player.position !== 'P' || player.twoWay?.role !== 'batter') return value;
  const scale = Number.isFinite(player.twoWay.penaltyScale)
    ? Math.max(0, Math.min(1, player.twoWay.penaltyScale))
    : 1;
  return value + (-0.9 - value) * scale;
}

export const runnerValue = (player: LineupPlayer) => boundedRating(player.traits?.speed);

export function defenseValue(player: LineupPlayer) {
  return (
    0.45 * boundedRating(player.fieldingProfile?.handling) +
    0.2 * boundedRating(player.fieldingProfile?.arm) +
    0.2 * boundedRating(player.traits?.reads) +
    0.15 * runnerValue(player)
  );
}

export function worthBenchMove(
  gain: number,
  threshold: number,
  available: number,
  policy: ManagerPolicy,
): boolean {
  return gain >= threshold + policy.benchDepth / Math.max(1, available);
}
