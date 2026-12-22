import type { LineupPlayer, Position, ThrowingHand } from '#models/exhibition';
import { playerDevelopmentPolicy as policy } from '#data/player-development';
import {
  relatedPositionWeights,
  supportsGeneratedPosition,
} from '#data/generation/secondary-positions';
import { randomFor } from '#helpers/generation/selection';
import { weightedChoice } from '#helpers/random';
import type { ScoutingGrade } from '#models/scouting';

export type Positions = Pick<LineupPlayer, 'position' | 'secondaryPositions' | 'trainedPositions'>;
export interface PositionEvidence {
  readonly plateAppearances: number;
  readonly fieldingComplete: boolean;
  readonly outs: Readonly<Partial<Record<Position | 'P', number>>>;
  readonly designatedHitterStarts?: number;
  readonly battingGrade?: ScoutingGrade;
}

export function hasParticipation(evidence: PositionEvidence) {
  return (
    evidence.plateAppearances >= policy.minimumPlateAppearances ||
    (evidence.fieldingComplete &&
      Object.entries(evidence.outs).reduce(
        (sum, [p, outs]) => sum + (p === 'P' || p === 'DH' ? 0 : (outs ?? 0)),
        0,
      ) >= policy.minimumDefensiveOuts)
  );
}

/** Use sustained DH deployment and a qualified bat before retiring a fielding role. */
export function canBecomeDh(evidence: PositionEvidence) {
  const defensiveOuts = Object.entries(evidence.outs).reduce(
    (sum, [position, outs]) => sum + (position === 'DH' || position === 'P' ? 0 : (outs ?? 0)),
    0,
  );
  return (
    evidence.fieldingComplete &&
    (evidence.designatedHitterStarts ?? 0) >= policy.minimumDhStarts &&
    defensiveOuts < policy.retainedPositionOuts &&
    (evidence.battingGrade === 'A' ||
      evidence.battingGrade === 'B' ||
      evidence.battingGrade === 'C')
  );
}

/** Use permanent training only. Temporary coverage never changes these fields. */
export function positionDecision(
  player: Positions & { readonly throws: ThrowingHand },
  evidence: PositionEvidence,
  seed: number,
  season: string,
  id: string,
  allowRemoval = true,
  additionChance: number = policy.additionChance,
) {
  if (player.position === 'P') return undefined;
  const primary = player.position;
  const trained = new Set<Exclude<Position, 'DH'>>(
    (player.trainedPositions ?? player.secondaryPositions ?? []).filter(
      (p): p is Exclude<Position, 'DH'> => p !== 'DH',
    ),
  );
  if (primary !== 'DH') trained.add(primary);
  const draw = (key: string) => randomFor(seed, `${policy.randomStream}/${season}/${id}/${key}`)();
  if (allowRemoval && primary !== 'DH' && canBecomeDh(evidence)) {
    return { outcome: 'converted' as const, positions: positionFields('DH', trained) };
  }
  const unused = [...trained]
    .filter(
      (p) =>
        p !== primary &&
        p !== 'C' &&
        (evidence.outs[p] ?? 0) === 0 &&
        [...trained].some(
          (other) => other !== p && (evidence.outs[other] ?? 0) >= policy.retainedPositionOuts,
        ),
    )
    .sort();
  if (allowRemoval && evidence.fieldingComplete && unused.length) {
    const removed = unused[Math.floor(draw('remove') * unused.length)];
    trained.delete(removed);
    return { outcome: 'removed' as const, positions: positionFields(primary, trained) };
  }
  if (draw('add') >= additionChance) return undefined;
  const choices = relatedPositionWeights(primary).filter(
    ([p]) =>
      p !== 'C' &&
      p !== 'DH' &&
      p !== primary &&
      !trained.has(p) &&
      supportsGeneratedPosition(p, player.throws),
  );
  const [first, ...rest] = choices;
  if (!first) return undefined;
  const added = weightedChoice([first, ...rest], draw('position')) as Exclude<Position, 'DH'>;
  trained.add(added);
  return { outcome: 'added' as const, positions: positionFields(primary, trained) };
}

function positionFields(primary: Position, trained: Set<Exclude<Position, 'DH'>>): Positions {
  const all = [...trained].sort();
  return {
    position: primary,
    trainedPositions: all,
    secondaryPositions: all.filter((p) => p !== primary),
  };
}
