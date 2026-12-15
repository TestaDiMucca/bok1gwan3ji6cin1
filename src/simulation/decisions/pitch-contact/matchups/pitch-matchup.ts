import type { LineupPlayer, ThrowingHand } from '#models/exhibition';
import type { Pitch } from '#models/game-result';
import type { BatterTuning } from '#simulation/models/tuning';
import type { PitchMatchupTuning } from '#simulation/models/contact-physics';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { pitchTypes } from '#models/pitch-types';

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function applyPitchMatchup(
  pitch: Pitch,
  batter: LineupPlayer,
  throws: ThrowingHand | undefined,
  batting: BatterTuning,
  contactAdjustment: number,
  tuning?: PitchMatchupTuning,
) {
  if (!tuning) return { batting, contactAdjustment };
  const hand =
    batter.bats === 'switch' && throws ? (throws === 'left' ? 'right' : 'left') : batter.bats;
  const platoon = hand && hand !== 'switch' && throws ? (hand === throws ? -1 : 1) : 0;
  const speed = clamp(
    pitch.velocity - (tuning.referenceVelocity[pitch.kind] ?? pitchTypes[pitch.kind].referenceMph),
    -tuning.velocityWindow,
    tuning.velocityWindow,
  );
  const edge = clamp(Math.max(Math.abs(pitch.x), Math.abs(pitch.y)), 0, 1.5) / 1.5;
  const coverage = boundedRating(batter.battingProfile?.zoneCoverage) * edge;
  const swing = coverage * tuning.coverageSwing - speed * tuning.velocitySwingPerMph;
  return {
    batting: {
      ...batting,
      zoneSwingRate: batting.zoneSwingRate + swing,
      chaseSwingRate: batting.chaseSwingRate + swing,
    },
    contactAdjustment:
      contactAdjustment +
      platoon * tuning.platoonContact +
      coverage * tuning.coverageContact -
      speed * tuning.velocityContactPerMph,
  };
}
