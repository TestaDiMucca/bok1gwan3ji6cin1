import { weightedChoice, type Random, type Weights } from '#helpers/random';
import type { BattingSide, Count, Pitch, PitchKind } from '#models/game-result';
import type { PitchingTuning } from '#simulation/models/tuning';

interface PitchOffering {
  readonly kind: PitchKind;
  readonly velocity: number;
}

type Repertoire = readonly [PitchOffering, ...PitchOffering[]];
export type PitchingMatchup = Readonly<Record<BattingSide, Repertoire>>;

export function selectPitch(repertoire: Repertoire, count: Count, tuning: PitchingTuning, random: Random): Pitch {
  const [first, ...other] = repertoire;
  const choices: Weights<PitchOffering> = [
    [first, tuning.mix[first.kind]],
    ...other.map((offering) => [offering, tuning.mix[offering.kind]] as const),
  ];
  const offering = weightedChoice(choices, random());
  const velocity = Math.round(offering.velocity + (random() * 2 - 1) * tuning.velocitySpread);

  const zoneRate = tuning.zoneRate + (count.balls === 3 ? tuning.threeBallZoneBoost : 0);
  const location = pitchLocation(random() < zoneRate, tuning.chaseWidth, random);
  return { kind: offering.kind, velocity, ...location };
}

function pitchLocation(inZone: boolean, chaseWidth: number, random: Random): Pick<Pitch, 'x' | 'y'> {
  const across = random() * 2 - 1;
  if (inZone) return { x: across, y: random() * 2 - 1 };

  const sign = random() < 0.5 ? -1 : 1;
  const outside = sign * (1 + (1 - random()) * chaseWidth);
  return random() < 0.5 ? { x: outside, y: across } : { x: across, y: outside };
}
