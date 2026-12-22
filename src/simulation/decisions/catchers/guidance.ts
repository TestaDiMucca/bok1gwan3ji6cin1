import type { ExhibitionTeam, FieldingPosition, LineupPlayer } from '#models/exhibition';
import type { PitchRepertoire, PitchOffering } from '#models/player-profile';
import type { PitchingTuning } from '#simulation/models/tuning';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { fielderAt } from '#simulation/rules/assignments';
import { pitchTypes, pitchUsage } from '#models/pitch-types';

export interface CatcherGuidanceTuning {
  readonly version: 1;
  readonly mixAdjustment: number;
  readonly zoneAdjustment: number;
  readonly preparationMs: number;
}

type PreparedDefense = ExhibitionTeam & { readonly catcherPreparationMs?: number };

function catcherReads(defense: ExhibitionTeam) {
  return boundedRating(fielderAt(defense, 'C')?.traits?.reads);
}

function callingPreference(batter: LineupPlayer) {
  return boundedRating(
    (boundedRating(batter.battingProfile?.power) - boundedRating(batter.battingProfile?.contact)) /
      2,
  );
}

/** Calling alters the intended attack; execution, velocity, and the repertoire remain the pitcher's. */
export function catcherPitchMix(
  repertoire: PitchRepertoire,
  pitching: PitchingTuning,
  defense: ExhibitionTeam,
  batter: LineupPlayer,
  tuning?: CatcherGuidanceTuning,
  useHardFamily = false,
): PitchRepertoire {
  if (!tuning) return repertoire;
  const adjustment =
    catcherReads(defense) *
    callingPreference(batter) *
    Math.min(1, Math.max(0, tuning.mixAdjustment));
  if (!adjustment) return repertoire;
  const adjust = (offering: PitchOffering): PitchOffering => ({
    ...offering,
    usage:
      (offering.usage ?? pitchUsage(offering.kind, pitching.mix[offering.kind])) *
      (1 +
        adjustment *
          ((
            useHardFamily
              ? pitchTypes[offering.kind].family === 'fast'
              : offering.kind === 'fastball'
          )
            ? -1
            : 1)),
  });
  const [first, ...others] = repertoire;
  return [adjust(first), ...others.map(adjust)];
}

export function catcherPitchTargets(
  pitching: PitchingTuning,
  defense: ExhibitionTeam,
  batter: LineupPlayer,
  tuning?: CatcherGuidanceTuning,
): PitchingTuning {
  if (!tuning) return pitching;
  const adjustment =
    catcherReads(defense) *
    callingPreference(batter) *
    Math.min(1, Math.max(0, tuning.zoneAdjustment));
  return adjustment
    ? { ...pitching, zoneRate: Math.max(0, Math.min(1, pitching.zoneRate - adjustment)) }
    : pitching;
}

/** This context is derived before contact, so the catcher cannot know the realized ball trajectory. */
export function prepareCatcherDefense(
  defense: ExhibitionTeam,
  tuning?: CatcherGuidanceTuning,
): ExhibitionTeam {
  return tuning
    ? ({
        ...defense,
        catcherPreparationMs: catcherReads(defense) * Math.max(0, tuning.preparationMs),
      } as PreparedDefense)
    : defense;
}

/** Preserve each fielder's own reads and do not add the catcher's preparation to their own play. */
export function catcherPreparation(defense: ExhibitionTeam, position: FieldingPosition): number {
  return position === 'C' ? 0 : ((defense as PreparedDefense).catcherPreparationMs ?? 0);
}
