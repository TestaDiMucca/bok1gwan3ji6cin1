import type { Random } from '#helpers/random';
import type { BattedBall, PitchOutcome } from '#models/game-result';
import type { ExhibitionTeam, FieldingPosition } from '#models/exhibition';
import type { FrozenParkContext } from '#models/park';
import type { RangeFieldingTuning } from '#simulation/models/fielding-tuning';
import { insideFoulLimit, parkCoordinates } from '#helpers/parks/layout';
import { fielderAt } from '#simulation/rules/assignments';
import { approach } from '#simulation/decisions/defense/range-fielding';

const positions: readonly FieldingPosition[] = ['C', 'P', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];

/** Check a sampled foul fly against the saved limits and the fielders' arrival times. */
export function caughtFoulInPark(
  outcome: PitchOutcome,
  rate: number | undefined,
  location: Random,
  catchRoll: Random,
  park: FrozenParkContext,
  defense: ExhibitionTeam,
  tuning: RangeFieldingTuning,
): BattedBall | undefined {
  // Foul tips and bunts retain their existing count and catch rules.
  if (outcome !== 'foul' || !rate || rate <= 0) return;
  const side = location() < 0.5 ? -1 : 1;
  const near = location() < 0.4;
  const angle = (side * (45 + location() * (near ? 125 : 35)) * Math.PI) / 180;
  const distance = near ? 12 + location() * 85 : 90 + location() * 230;
  const feet = { x: Math.sin(angle) * distance, y: Math.cos(angle) * distance };
  if (!insideFoulLimit(feet, park)) return;
  const point = parkCoordinates(feet, park);
  const hang = 1800 + location() * 2700;
  const candidates = positions
    .flatMap((position) => {
      const player = fielderAt(defense, position);
      return player
        ? [
            {
              position,
              arrival: approach(
                position,
                player,
                tuning,
                0,
                park,
                defense.defensivePlan?.starts,
              ).arrive(point),
            },
          ]
        : [];
    })
    .sort((a, b) => a.arrival - b.arrival);
  if (!candidates.length || candidates[0].arrival > hang || catchRoll() >= rate) return;
  const candidate = candidates[0];
  return {
    ...point,
    launchAngle: 60,
    kind: distance > 140 ? 'flyBall' : 'popup',
    fielder: candidate.position,
    fielding: {
      fielder: candidate.position,
      reactionMs: 0,
      arrivalMs: candidate.arrival,
      ballArrivalMs: hang,
      possessionMs: hang,
    },
    motion: [{ kind: 'flight', from: { x: 0, y: 0 }, to: point, startMs: 0, endMs: hang }],
  };
}
