export interface PitchSelectionTuning {
  /** Selects the frozen behavior. Study stages add one group of effects at a time. */
  readonly version: 1;
  readonly stage: 1 | 2 | 3 | 4;
  /** Lowers strike intent with two strikes unless the count has three balls. */
  readonly countIntent: number;
  /** Share of strike targets aimed near an edge. */
  readonly edgeShare: number;
  /** Adds strike intent to offset edge targets that miss the zone during execution. */
  readonly zoneCompensation: number;
  /** Strength of the pitch type's target preference. */
  readonly targetPreference: number;
  /** Changes pitch mix weights in a full count and with two strikes. */
  readonly countMixScale: number;
  /** Reduces the full-count mix change when the batter has two strikes. */
  readonly twoStrikeMixScale: number;
  /** Keeps each offered pitch eligible after a mix adjustment. */
  readonly minimumMixScale: number;
  /** Biases horizontal targets toward the batter's inside edge. */
  readonly insidePreference: number;
  /** Defines target distances in normalized strike-zone units. */
  readonly targets: {
    readonly zoneExtent: number;
    readonly zoneLimit: number;
    readonly edgeStart: number;
    readonly edgeWidth: number;
    readonly chaseStart: number;
    readonly chaseWidth: number;
    readonly crossExtent: number;
    readonly crossLimit: number;
  };
  /** Scales command scatter for planned targets. */
  readonly commandScale: number;
  /** Scales forced inside-miss odds after scatter. Zero disables forced misses. */
  readonly insideMissOddsScale: number;
  /** Maximum swing change from the distance to the zone center. */
  readonly locationSwing: number;
  /** Maximum contact change from the distance to the zone center. */
  readonly locationContact: number;
  /** Changes the hit mix on central contact without changing the hit rate. */
  readonly locationPower: number;
  /** Centers the location adjustment near the usual contact point. */
  readonly centerBalance: number;
  /** Raises swings just outside the zone and reduces them farther away. */
  readonly chaseBalance: number;
  /** Scales the existing reads and risk ratings in selection and response. */
  readonly batterTendency: number;
  /** Maximum contact change from the previous pitch in the same appearance. */
  readonly sequenceContact: number;
  /** Maximum distance in zone units for a repeated location. */
  readonly repeatDistance: number;
  /** Minimum speed difference in mph for a change-of-speed sequence. */
  readonly sequenceSpeedDifference: number;
  /** Maximum contact adjustment for a pitch with extreme quality. */
  readonly qualityContact?: number;
  /** Maximum proportional selection change for extreme pitch quality. */
  readonly qualityMix?: number;
  /** Reduce repeated pitch weights by this share when alternatives exist. */
  readonly repeatMix?: number;
  /** Record slower emergency changeups as lobs. Omission preserves the frozen behavior. */
  readonly emergencyLobMaxMph?: number;
}
