import type { V3Tuning } from '#simulation/models/v3-tuning';
import type { FieldingPosition } from '#models/exhibition';
import type { BattedBall } from '#models/game-result';

interface PlateAction {
  readonly blockMs: number;
  readonly possessionMs: number;
  readonly runnerMs: number;
  readonly impedesRunner: boolean;
  readonly legitimateThrow: boolean;
}

/** A catcher may receive a throw in the lane. An unneeded block without the ball is illegal. */
export function illegalPlateBlock(action: PlateAction) {
  return (
    action.impedesRunner &&
    !action.legitimateThrow &&
    action.blockMs >= 0 &&
    action.blockMs < action.possessionMs &&
    action.blockMs <= action.runnerMs
  );
}

/** Sample a rare, close tag attempt in which the catcher blocks without a play on the throw. */
export function samplePlateBlock(
  receiver: FieldingPosition,
  runnerId: string,
  runnerMs: number,
  possessionMs: number,
  tagMs: number,
  policy: V3Tuning['homePlateBlock'],
  roll: () => number,
) {
  if (!policy || receiver !== 'C' || tagMs > runnerMs || runnerMs - tagMs > policy.windowMs) return;
  const blockMs = Math.max(0, possessionMs - policy.windowMs);
  if (
    !illegalPlateBlock({
      blockMs,
      possessionMs,
      runnerMs,
      impedesRunner: true,
      legitimateThrow: false,
    })
  )
    return;
  if (roll() >= policy.chance) return;
  return { runnerId, blockMs, possessionMs };
}

export function resolvePlateTag(input: {
  readonly attempted: boolean;
  readonly receiver: FieldingPosition;
  readonly runnerId: string;
  readonly runnerMs: number;
  readonly possessionMs: number;
  readonly tagMs: number;
  readonly block?: { readonly policy: V3Tuning['homePlateBlock']; readonly roll: () => number };
}) {
  const { attempted, receiver, runnerId, runnerMs, possessionMs, tagMs, block } = input;
  const plateBlock =
    attempted && block
      ? samplePlateBlock(
          receiver,
          runnerId,
          runnerMs,
          possessionMs,
          tagMs,
          block.policy,
          block.roll,
        )
      : undefined;
  return { tagged: attempted && !plateBlock, plateBlock };
}

/** Apply the same obstruction rule to an inside-the-park attempt. */
export function insideParkBlock(
  contact: BattedBall | undefined,
  runnerId: string,
  policy: V3Tuning['homePlateBlock'],
  roll: () => number,
) {
  const race = contact?.insidePark;
  const possession = contact?.fielding?.throwArrivalMs;
  if (!contact || !race || race.result !== 'out' || possession === undefined) return;
  const block = samplePlateBlock(
    'C',
    runnerId,
    race.runnerHomeMs,
    possession,
    race.tagMs,
    policy,
    roll,
  );
  if (!block) return;
  return { ...contact, plateBlock: block, insidePark: { ...race, result: 'safe' as const } };
}
