import { weightedChoice, type Random, type Weights } from '#helpers/random';
import type { BattingSide, Count, Pitch } from '#models/game-result';
import type { PitchOffering, PitchRepertoire } from '#models/player-profile';
import type { PitchingTuning } from '#simulation/models/tuning';

export type PitchingMatchup = Readonly<Record<BattingSide, PitchRepertoire>>;

export function selectPitch(
  repertoire: PitchRepertoire,
  count: Count,
  tuning: PitchingTuning,
  random: Random,
): Pitch {
  const [first, ...other] = repertoire;
  const choices: Weights<PitchOffering> = [
    [first, first.usage ?? tuning.mix[first.kind] ?? 0.8],
    ...other.map(
      (offering) => [offering, offering.usage ?? tuning.mix[offering.kind] ?? 0.8] as const,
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
