import type { SimulationTuning } from '#simulation/models/tuning';
import type { PitchSelectionTuning } from '#simulation/models/pitch-selection-tuning';
import { standardV16 } from './standard-v16.ts';

// These bounds keep the existing pitch and contact rates as the main inputs.
export const pitchSelectionV1: PitchSelectionTuning = {
  version: 1,
  stage: 4,
  countIntent: 0.045,
  edgeShare: 0.3,
  // Restore called-strike opportunities lost when command scatter crosses the edge.
  zoneCompensation: 0.045,
  targetPreference: 0.16,
  countMixScale: 4,
  twoStrikeMixScale: 0.6,
  minimumMixScale: 0.1,
  insidePreference: 0.2,
  // Keep edge targets close enough for command to move them across the zone boundary.
  targets: {
    zoneExtent: 0.78,
    zoneLimit: 0.85,
    edgeStart: 0.83,
    edgeWidth: 0.22,
    chaseStart: 1.06,
    chaseWidth: 0.75,
    crossExtent: 0.85,
    crossLimit: 0.95,
  },
  commandScale: 2,
  // Wider chase targets reach the inside-miss branch more often.
  insideMissOddsScale: 0.4,
  locationSwing: 0.025,
  locationContact: 0.018,
  locationPower: 0.025,
  centerBalance: 0.35,
  chaseBalance: 0.4,
  batterTendency: 0.018,
  sequenceContact: 0.006,
  repeatDistance: 0.45,
  sequenceSpeedDifference: 6,
  // Very slow emergency changeups can become high lobs without a separate pitch call.
  emergencyLobMaxMph: 61,
};

/** Adds count-based targets and location and sequence effects to new game freezes. */
export const standardV17 = {
  ...standardV16,
  staff: {
    ...standardV16.staff,
    substitutions: {
      ...standardV16.staff.substitutions,
      nonDh: {
        ...standardV16.staff.substitutions?.nonDh,
        // Use the game's blowout margin instead of a separate score limit for double switches.
        doubleSwitchMargin: undefined,
      },
    },
  },
  v3: { ...standardV16.v3, pitchSelection: pitchSelectionV1 },
} satisfies SimulationTuning;

// Calibration stages share the candidate settings and are never selected for new seasons.
export const pitchStudyA = {
  ...standardV17,
  v3: { ...standardV17.v3, pitchSelection: { ...pitchSelectionV1, stage: 1 as const } },
};
export const pitchStudyB = {
  ...standardV17,
  v3: { ...standardV17.v3, pitchSelection: { ...pitchSelectionV1, stage: 2 as const } },
};
export const pitchStudyC = {
  ...standardV17,
  v3: { ...standardV17.v3, pitchSelection: { ...pitchSelectionV1, stage: 3 as const } },
};
