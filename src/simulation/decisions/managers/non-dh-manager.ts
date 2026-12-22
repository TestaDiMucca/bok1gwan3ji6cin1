import type { AvailablePitcher, GamePitcher, LineupPlayer } from '#models/exhibition';
import type { StaffTuning, SubstitutionPolicy } from '#simulation/models/manager-policy';
import type { GameState } from '#simulation/rules/game-flow';
import { bestDepthReplacement } from './bench-depth.ts';
import { battingValue, defenseValue } from './manager.ts';
import {
  effectiveWorkload,
  mayReplacePitcher,
  workloadBudget,
  type Outing,
} from '#simulation/decisions/workload';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';
import { defaultBlowoutMargin } from '#simulation/rules/substitutions/emergency-lineup';

export interface ReliefPinchHitDoubleSwitch {
  readonly slot: number;
  readonly position: LineupPlayer['position'];
  readonly outgoingId: string;
}

export function preferReliefPinchHit(
  pitcher: GamePitcher & Partial<AvailablePitcher>,
  outing: Outing,
  game: {
    readonly state: GameState;
    readonly innings: number;
    readonly deficit: number;
    readonly starterId: string;
  },
  tuning: StaffTuning,
) {
  const { state, innings, deficit, starterId } = game;
  const policy = tuning.substitutions?.nonDh;
  if (
    !policy ||
    pitcher.id === starterId ||
    pitcher.trainedPitcher === false ||
    !mayReplacePitcher(outing)
  )
    return false;

  if (
    state.inning < innings - policy.reliefPinchHitFromEnd ||
    Math.abs(deficit) > policy.reliefPinchHitMargin
  )
    return false;

  const bulkStillUseful =
    pitcher.workloadRole === 'long' &&
    effectiveWorkload(outing) < workloadBudget(pitcher, tuning) * tuning.fatigueStart;
  return !(policy.keepLongReliefBeforeLate && bulkStillUseful && state.inning < innings - 2);
}

export function doubleSwitch(
  {
    lineup,
    bench,
    pitcherSlot,
    due,
    lead,
    arm,
    blowoutMargin,
  }: {
    readonly lineup: readonly LineupPlayer[];
    readonly bench: readonly LineupPlayer[];
    readonly pitcherSlot: number;
    readonly due: number;
    readonly lead: number;
    readonly arm: AvailablePitcher;
    readonly blowoutMargin?: number;
  },
  policy: SubstitutionPolicy,
) {
  const settings = policy.nonDh;
  if (!settings || pitcherSlot < 0 || lineup[pitcherSlot].position !== 'P') return undefined;
  if (!canSpendFielder(lead, arm, settings, blowoutMargin)) return undefined;
  const distance = (slot: number) => (slot - due + lineup.length) % lineup.length;
  const untilPitcher = distance(pitcherSlot);
  if (untilPitcher > 2) return undefined;
  const value = (player: LineupPlayer) => battingValue(player) * 0.65 + defenseValue(player) * 0.35;
  let best: { slot: number; player: LineupPlayer; merit: number } | undefined;
  for (const [slot, fielder] of lineup.entries()) {
    if (fielder.position === 'P' || fielder.position === 'DH') continue;
    const delay = distance(slot) - untilPitcher;
    if (delay < settings.doubleSwitchMinimumDelay) continue;
    const candidate = bestDepthReplacement({ lineup, bench }, slot, value, policy);
    if (!candidate || candidate.gain < -settings.doubleSwitchMaximumValueDrop) continue;
    const merit = candidate.gain + 0.02 * delay;
    if (!best || merit > best.merit) best = { slot, player: candidate.player, merit };
  }
  return best;
}

export function reliefPinchHitDoubleSwitch(
  lineup: readonly LineupPlayer[],
  pitcherSlot: number,
  due: number,
  pinchHitter: LineupPlayer,
  policy: SubstitutionPolicy,
): ReliefPinchHitDoubleSwitch | undefined {
  const settings = policy.nonDh;
  if (!settings || pitcherSlot < 0) return undefined;
  const distance = (slot: number) => (slot - due + lineup.length) % lineup.length;
  let best: (ReliefPinchHitDoubleSwitch & { merit: number }) | undefined;
  for (const [slot, fielder] of lineup.entries()) {
    if (slot === pitcherSlot || fielder.position === 'P' || fielder.position === 'DH') continue;
    const delay = distance(slot);
    if (delay < settings.doubleSwitchMinimumDelay || !canCover(pinchHitter, fielder.position))
      continue;
    const defensiveGain = defenseValue(pinchHitter) - defenseValue(fielder);
    if (defensiveGain < -settings.doubleSwitchMaximumValueDrop) continue;
    const merit = defensiveGain + 0.02 * delay;
    if (!best || merit > best.merit)
      best = { slot, position: fielder.position, outgoingId: fielder.id, merit };
  }
  if (!best) return undefined;
  return { slot: best.slot, position: best.position, outgoingId: best.outgoingId };
}

function canSpendFielder(
  lead: number,
  arm: AvailablePitcher,
  settings: NonNullable<SubstitutionPolicy['nonDh']>,
  blowoutMargin = defaultBlowoutMargin,
) {
  const insideMargin =
    settings.doubleSwitchMargin === undefined
      ? Math.abs(lead) < blowoutMargin
      : Math.abs(lead) <= settings.doubleSwitchMargin;
  return insideMargin && (!settings.doubleSwitchBulkOnly || arm.workloadRole !== 'short');
}
