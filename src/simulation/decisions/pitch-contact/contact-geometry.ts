import type { Random } from '#helpers/random';
import type { FieldingPosition } from '#models/exhibition';
import type {
  BattedBall,
  ContactKind,
  ContactOutcome,
  FairBall,
  FieldPoint,
} from '#models/game-result';
import type { ContactTuning } from '#simulation/models/tuning';

const outsByContact: Record<ContactKind, FairBall> = {
  groundBall: 'groundout',
  lineDrive: 'lineout',
  flyBall: 'flyout',
  popup: 'popout',
};

export function classifyContact(angle: number, tuning: ContactTuning): ContactKind {
  if (angle > tuning.popupAngle) return 'popup';
  if (angle >= tuning.flyBallAngle) return 'flyBall';
  if (angle >= tuning.lineDriveAngle) return 'lineDrive';
  return 'groundBall';
}

export function resolveContact(
  outcome: ContactOutcome,
  tuning: ContactTuning,
  random: Random,
  physics?: SampledExitSpeed,
): { outcome: FairBall; contact: BattedBall } {
  return resolveSampledContact(outcome, sampleContact(outcome, tuning, random, physics));
}

export interface SampledExitSpeed {
  readonly speed: number;
  readonly reference: number;
  readonly distancePerMph: number;
}

export function sampleContact(
  outcome: ContactOutcome,
  tuning: ContactTuning,
  random: Random,
  physics?: SampledExitSpeed,
) {
  const { angle, distance } = tuning.profiles[outcome];
  const roundedAngle = Math.round(sample(angle, random));
  const launchAngle = roundedAngle === 0 ? 0 : roundedAngle;
  const kind = classifyContact(launchAngle, tuning);
  let range = sample(distance, random) * (kind === 'popup' ? tuning.popupRange : 1);
  if (physics)
    range *= Math.max(
      0.8,
      Math.min(1.2, 1 + (physics.speed - physics.reference) * physics.distancePerMph),
    );
  if (tuning.airCarry !== undefined && kind !== 'groundBall') range *= tuning.airCarry;
  const spray = (random() * 2 - 1) * (Math.PI / 4);
  return {
    range,
    contact: {
      x: Math.sin(spray) * range,
      y: Math.cos(spray) * range,
      launchAngle,
      kind,
      ...(physics && { exitSpeed: physics.speed }),
    },
  };
}

export function resolveSampledContact(
  outcome: ContactOutcome,
  { contact, range }: ReturnType<typeof sampleContact>,
): { outcome: FairBall; contact: BattedBall } {
  if (outcome !== 'groundout' && outcome !== 'flyout') {
    return { outcome, contact };
  }
  const { kind } = contact;
  return {
    outcome: outsByContact[kind],
    contact: { ...contact, fielder: fieldingPosition(contact, range) },
  };
}

function sample([low, high]: readonly [number, number], random: Random): number {
  return low + (high - low) * random();
}

function fieldingPosition({ x, y }: FieldPoint, range: number): FieldingPosition {
  const direction = x / y;
  if (range >= 0.55) {
    if (direction < -0.28) return 'LF';
    if (direction > 0.28) return 'RF';
    return 'CF';
  }
  if (range < 0.32 && Math.abs(direction) < 0.25) return 'P';
  if (direction < -0.58) return '3B';
  if (direction > 0.58) return '1B';
  return direction < 0 ? 'SS' : '2B';
}
