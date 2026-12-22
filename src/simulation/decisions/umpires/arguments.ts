import type { FrozenUmpire, UmpireCall } from '#models/umpire';
import type { Player } from '#models/exhibition';
import type { UmpirePolicy } from '#simulation/models/umpire-policy';

/** Decide whether a disadvantaged participant has grounds to argue. */
export function arguesCall(
  call: UmpireCall,
  player: Pick<Player, 'quirks' | 'traits'>,
  umpire: FrozenUmpire,
  policy: UmpirePolicy,
  roll: () => number,
) {
  const close =
    Math.abs(call.margin) <=
    (call.kind === 'pitch' ? policy.argumentEdgeWidth : policy.homeWindowMs);
  const hothead = player.quirks?.some(({ key, strength }) => key === 'hothead' && strength > 0);
  const blatant =
    call.reference !== call.ruling &&
    (call.kind === 'pitch'
      ? Math.abs(call.margin) > policy.argumentEdgeWidth
      : Math.abs(call.margin) >= policy.blatantHomeMs);
  const chance =
    hothead && close
      ? policy.argumentChance
      : !hothead && blatant && (player.traits?.composure ?? 0) < -0.5
        ? policy.blatantChance
        : 0;
  // Limited samples have already been blended toward the league mean at freeze time.
  const risk = 1 + Math.min(0.25, Math.max(0, 1 - (umpire.priorScore ?? 1)) * 0.5);
  return chance > 0 && roll() < Math.min(1, chance * risk);
}

export function argumentEjection(policy: UmpirePolicy, benchAdvice: number, roll: () => number) {
  return (
    roll() <
    Math.max(0, Math.min(1, policy.ejectionChance * (1 - benchAdvice * policy.adviceLimit)))
  );
}
