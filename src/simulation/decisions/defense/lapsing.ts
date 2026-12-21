import { baseCoordinates } from '#helpers/field-layout';
import type { Random } from '#helpers/random';
import type { ExhibitionTeam } from '#models/exhibition';
import type { BattedBall, FairBall } from '#models/game-result';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import { fielderAt } from '#simulation/rules/assignments';
import { quirkStrength } from '#simulation/differentiation/quirks';

interface LapseContext {
  readonly defense: ExhibitionTeam;
  readonly bases: readonly (string | null)[];
  readonly tuning: NonNullable<V3Tuning['lapsing']>;
  readonly race: Random;
  readonly field: Random;
  readonly throw: Random;
}

/** Apply a lapse only to a recorded, ordinarily playable out. */
export function fieldingLapse(
  result: { readonly outcome: FairBall | 'reachedOnError'; readonly contact: BattedBall },
  context: LapseContext,
) {
  const { contact, outcome } = result;
  const timing = contact.fielding;
  if (outcome !== 'groundout' && outcome !== 'flyout' && outcome !== 'lineout') return result;
  if (!timing || !routineOut(result, timing, context.tuning.ordinaryOutThreshold)) return result;
  const player = fielderAt(context.defense, timing.fielder);
  const strength = quirkStrength(player ?? {}, 'lapsing');
  if (!strength) return result;
  if (context.field() < context.tuning.field * strength) {
    return {
      outcome: 'reachedOnError' as const,
      contact: {
        ...contact,
        fielder: undefined,
        fielding: { ...timing, misplay: 'muff' as const, ordinaryOut: outcome },
      },
    };
  }
  if (
    !wrongThrowEligible(context, timing, outcome) ||
    context.throw() >= context.tuning.throw * strength
  )
    return result;
  // With only first occupied, third has no forced runner. A throw there misses the routine out.
  const wrongThrowBase = 3 as const;
  const start = timing.releaseMs!;
  const point = { x: contact.x, y: contact.y };
  const distanceTo = (base: 1 | 3) =>
    Math.hypot(point.x - baseCoordinates[base].x, point.y - baseCoordinates[base].y);
  const end =
    start +
    ((timing.throwArrivalMs! - start) * distanceTo(3)) / Math.max(distanceTo(1), Number.EPSILON);
  return {
    outcome: 'fieldersChoice' as const,
    contact: {
      ...contact,
      fielding: { ...timing, wrongThrowBase, throwArrivalMs: end },
      motion: [
        {
          kind: 'roll' as const,
          from: baseCoordinates[4],
          to: point,
          startMs: 0,
          endMs: timing.ballArrivalMs,
        },
        {
          kind: 'throw' as const,
          from: point,
          to: baseCoordinates[wrongThrowBase],
          startMs: start,
          endMs: end,
        },
      ],
    },
  };
}

type Timing = NonNullable<BattedBall['fielding']>;
type LapseResult = { readonly outcome: FairBall | 'reachedOnError'; readonly contact: BattedBall };

function routineOut({ contact }: LapseResult, timing: Timing, threshold: number) {
  return (
    !timing.misplay &&
    !timing.wrongThrowBase &&
    !contact.wall &&
    !contact.boundary &&
    !contact.motion &&
    Boolean(timing.opportunity && timing.opportunity.expectedOuts >= threshold)
  );
}

function wrongThrowEligible(
  context: LapseContext,
  timing: Timing,
  outcome: LapseResult['outcome'],
) {
  const [first, second, third] = context.bases;
  return (
    outcome === 'groundout' &&
    first &&
    !second &&
    !third &&
    !['1B', '3B'].includes(timing.fielder) &&
    timing.throwArrivalMs !== undefined &&
    timing.releaseMs !== undefined
  );
}
