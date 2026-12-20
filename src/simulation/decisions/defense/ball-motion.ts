import { baseCoordinates } from '#helpers/field-layout';
import { shallowPickup } from '#helpers/field-recovery';
import type { FrozenParkContext } from '#models/park';
import type { BallMotionSegment, BattedBall, DefensiveTouch } from '#models/game-result';

/** Record only routes whose endpoints and times are known from fielding. */
export function recordBallMotion(
  contact: BattedBall | undefined,
  defense: readonly DefensiveTouch[],
  park?: FrozenParkContext,
): BattedBall | undefined {
  if (contact?.motion) return contact;
  const timing = contact?.fielding;
  if (!contact || !timing || defense[0]?.at.kind !== 'contact') return contact;
  const first = timing.ballArrivalMs;
  const possession = timing.possessionMs;
  if (!Number.isFinite(first) || first < 0 || possession === undefined || possession < first)
    return contact;
  const point = { x: contact.x, y: contact.y };
  const segments: BallMotionSegment[] = [
    {
      kind: contact.kind === 'groundBall' ? 'roll' : 'flight',
      from: baseCoordinates[4],
      to: point,
      startMs: 0,
      endMs: first,
    },
  ];
  // A missed airborne ball lands at its modeled landing point before a shallow roll.
  const pickup =
    contact.kind !== 'groundBall' && !timing.misplay
      ? shallowPickup(contact, defense[0], first / 1000, possession / 1000, park)
      : undefined;
  if (pickup)
    segments.push({
      kind: 'roll',
      from: point,
      to: pickup.point,
      startMs: first,
      endMs: possession,
    });
  const throws = recordedThrows(contact, defense, pickup?.point ?? point, possession);
  return throws ? { ...contact, motion: [...segments, ...throws] } : contact;
}

function recordedThrows(
  contact: BattedBall,
  defense: readonly DefensiveTouch[],
  previous: { x: number; y: number },
  heldAt: number,
) {
  const timing = contact.fielding!;
  const segments: BallMotionSegment[] = [];
  let holder = defense[0].fielder;
  for (const [index, touch] of defense.slice(1).entries()) {
    const target =
      touch.at.kind === 'base'
        ? baseCoordinates[touch.at.base]
        : touch.at.kind === 'point'
          ? touch.at.point
          : undefined;
    const start =
      index === 0 ? timing.releaseMs : index === 1 ? contact.forceRace?.relayReleaseMs : undefined;
    const end =
      index === 0 ? timing.throwArrivalMs : index === 1 ? contact.forceRace?.firstMs : undefined;
    if (!target || start === undefined || end === undefined || start < heldAt || end < start)
      return undefined;
    segments.push({
      kind: touch.fielder === holder ? 'carry' : 'throw',
      from: previous,
      to: target,
      startMs: start,
      endMs: end,
    });
    previous = target;
    heldAt = end;
    holder = touch.fielder;
  }
  return segments;
}
