import type { FrozenUmpire, UmpireCall, UmpireZone } from '#models/umpire';
import type { UmpirePolicy } from '#simulation/models/umpire-policy';
import type { Pitch } from '#models/game-result';
import type { BatterTuning } from '#simulation/models/tuning';

export const referenceZone: UmpireZone = { left: -1, right: 1, bottom: -1, top: 1 };

export interface UmpireRace {
  readonly umpire: FrozenUmpire;
  readonly policy: UmpirePolicy;
  readonly sequence: number;
  readonly roll: () => number;
  readonly fielderId?: string;
  readonly firstBasemanId?: string;
  readonly baseRoll?: () => number;
}

export function advisedSwing(
  batting: BatterTuning,
  pitch: Pick<Pitch, 'x' | 'y'>,
  umpire: FrozenUmpire | undefined,
  side: 'away' | 'home',
  policy: UmpirePolicy | undefined,
): BatterTuning {
  const observed = umpire?.observedZone;
  const advice = umpire?.advice?.[side].batting ?? 0;
  if (!observed || !policy || !advice) return batting;
  const shift = observedZoneShift(pitch, observed, policy) * advice * policy.adviceLimit;
  return {
    ...batting,
    zoneSwingRate: batting.zoneSwingRate + shift,
    chaseSwingRate: batting.chaseSwingRate + shift,
  };
}

function distanceToZone(x: number, y: number, zone: UmpireZone) {
  return Math.min(x - zone.left, zone.right - x, y - zone.bottom, zone.top - y);
}

function observedZoneShift(
  pitch: Pick<Pitch, 'x' | 'y'>,
  observed: UmpireZone,
  policy: UmpirePolicy,
) {
  const reference = distanceToZone(pitch.x, pitch.y, referenceZone);
  if (Math.abs(reference) > policy.edgeWidth) return 0;
  const perceived = distanceToZone(pitch.x, pitch.y, observed);
  return Math.tanh(perceived / policy.edgeWidth) - Math.tanh(reference / policy.edgeWidth);
}

export function receivingAdvice(
  pitch: Pick<Pitch, 'x' | 'y'>,
  umpire: FrozenUmpire | undefined,
  side: 'away' | 'home',
  policy: UmpirePolicy | undefined,
) {
  if (!umpire?.observedZone || !policy) return 0;
  return (
    observedZoneShift(pitch, umpire.observedZone, policy) * (umpire.advice?.[side].pitching ?? 0)
  );
}

function strike(distance: number) {
  return distance >= 0 ? ('calledStrike' as const) : ('ball' as const);
}

export function pitchCall(
  pitch: Pick<Pitch, 'x' | 'y'>,
  umpire: FrozenUmpire,
  policy: UmpirePolicy,
  sequence: number,
  receiving: number,
  roll: () => number,
): Extract<UmpireCall, { kind: 'pitch' }> {
  const margin = distanceToZone(pitch.x, pitch.y, referenceZone);
  const reference = strike(margin);
  if (!umpire.crewId)
    return {
      kind: 'pitch',
      reference,
      ruling: reference,
      margin,
      x: pitch.x,
      y: pitch.y,
      reason: 'zone',
      sequence,
    };
  const perceived = distanceToZone(pitch.x, pitch.y, umpire.zone);
  const frame =
    Math.abs(perceived) <= policy.frameWidth
      ? Math.max(-1, Math.min(1, receiving)) * policy.adviceLimit * umpire.accuracy
      : 0;
  let ruling = strike(perceived + frame);
  let reason: 'zone' | 'accuracy' | 'framing' =
    frame && ruling !== strike(perceived) ? 'framing' : 'zone';
  const distance = Math.abs(perceived + frame);
  const band = Math.max(0, 1 - distance / Math.max(policy.missBand, 0.0001));
  const uncertainty = (1 - Math.max(0, Math.min(1, umpire.accuracy))) * band;
  if (distance < policy.edgeWidth && roll() < uncertainty * 0.5) {
    ruling = ruling === 'ball' ? 'calledStrike' : 'ball';
    reason = 'accuracy';
  } else if (
    distance >= policy.edgeWidth &&
    Math.abs(margin) <= policy.missBand &&
    roll() < policy.maxMissChance * uncertainty
  ) {
    ruling = ruling === 'ball' ? 'calledStrike' : 'ball';
    reason = 'accuracy';
  }
  return { kind: 'pitch', reference, ruling, margin, x: pitch.x, y: pitch.y, reason, sequence };
}

export function homeCall(
  runnerId: string,
  runnerMs: number,
  legalTagOrTouchMs: number,
  umpire: FrozenUmpire,
  policy: UmpirePolicy,
  sequence: number,
  roll: () => number,
  fielderId?: string,
): Extract<UmpireCall, { kind: 'home' | 'base' }> {
  const margin = runnerMs - legalTagOrTouchMs;
  const reference = margin > 0 ? 'out' : 'safe';
  const proximity = Math.max(0, 1 - Math.abs(margin) / Math.max(1, policy.homeWindowMs));
  const chance =
    policy.homeMissChance * (1 - Math.max(0, Math.min(1, umpire.accuracy))) * proximity;
  const mistaken = Math.abs(margin) < policy.homeWindowMs && roll() < chance;
  return {
    kind: 'home',
    reference,
    ruling: mistaken ? (reference === 'out' ? 'safe' : 'out') : reference,
    margin,
    reason: mistaken ? 'accuracy' : 'timing',
    sequence,
    runnerId,
    ...(fielderId && { fielderId }),
  };
}

/** Compare a runner's touch with a legal tag or possession at a base. */
export function baseCall(
  base: 1 | 2 | 3,
  runnerId: string,
  runnerMs: number,
  legalDefenseMs: number,
  race: UmpireRace,
  fielderId?: string,
): Extract<UmpireCall, { kind: 'home' | 'base' }> {
  return {
    ...homeCall(
      runnerId,
      runnerMs,
      legalDefenseMs,
      race.umpire,
      race.policy,
      race.sequence,
      race.roll,
      fielderId,
    ),
    kind: 'base',
    base,
  };
}
