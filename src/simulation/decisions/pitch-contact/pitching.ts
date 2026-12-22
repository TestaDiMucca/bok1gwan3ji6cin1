import { weightedChoice, type Random, type Weights } from '#helpers/random';
import type { BattingSide, Count, Pitch } from '#models/game-result';
import type { GamePitcher } from '#models/exhibition';
import type { PitchOffering, PitchRepertoire } from '#models/player-profile';
import type { PitchingTuning } from '#simulation/models/tuning';
import { pitchUsage, pitchVelocityBounds } from '#models/pitch-types';

/** Apply a game-only effort instruction to the delivered speed. */
export function reducedPitchVelocity(
  kind: Pitch['kind'],
  velocity: number,
  effort?: number,
  maximum?: number,
) {
  if (!effort || !maximum) return velocity;
  const [low, high] = pitchVelocityBounds(kind);
  return Math.max(
    low,
    Math.min(high, Math.round(velocity - Math.min(1, Math.max(0, effort)) * maximum)),
  );
}

/** Record a very slow emergency changeup as a lob after its speed is known. */
export function emergencyLob(
  pitch: Pitch,
  pitcher: Pick<GamePitcher, 'trainedPitcher' | 'twoWay'>,
  maxMph?: number,
): Pitch {
  return maxMph !== undefined &&
    pitcher.trainedPitcher === false &&
    pitcher.twoWay?.role !== 'pitcher' &&
    pitch.kind === 'changeup' &&
    pitch.velocity <= maxMph
    ? { ...pitch, kind: 'eephus' }
    : pitch;
}

export type PitchingMatchup = Readonly<Record<BattingSide, PitchRepertoire>>;

export function selectPitch(
  repertoire: PitchRepertoire,
  count: Count,
  tuning: PitchingTuning,
  random: Random,
): Pitch {
  const [first, ...other] = repertoire;
  const choices: Weights<PitchOffering> = [
    [first, first.usage ?? pitchUsage(first.kind, tuning.mix[first.kind])],
    ...other.map(
      (offering) =>
        [offering, offering.usage ?? pitchUsage(offering.kind, tuning.mix[offering.kind])] as const,
    ),
  ];
  const offering = weightedChoice(choices, random());
  const velocity = Math.round(offering.velocity + (random() * 2 - 1) * tuning.velocitySpread);

  const zoneRate = tuning.zoneRate + (count.balls === 3 ? tuning.threeBallZoneBoost : 0);
  const effectiveRate =
    tuning.zoneRateScale === undefined
      ? zoneRate
      : Math.max(0, Math.min(1, zoneRate)) * tuning.zoneRateScale;
  const location = pitchLocation(random() < effectiveRate, tuning.chaseWidth, random);
  return { kind: offering.kind, velocity, ...location };
}

function pitchLocation(
  inZone: boolean,
  chaseWidth: number,
  random: Random,
): Pick<Pitch, 'x' | 'y'> {
  const across = random() * 2 - 1;
  if (inZone) return { x: across, y: random() * 2 - 1 };

  const sign = random() < 0.5 ? -1 : 1;
  const outside = sign * (1 + (1 - random()) * chaseWidth);
  return random() < 0.5 ? { x: outside, y: across } : { x: across, y: outside };
}
