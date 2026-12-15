import type { ClubStyle, LeagueRules } from '#models/league/league';
import type { Position } from '#models/exhibition';
import type { PitchKind } from '#models/pitch-types';
import type { BatterProfile, PitcherProfile } from '#models/player-profile';
import type { LeagueTuningId } from '#data/simulation/league-tuning';

// Sets the default seed for a newly created league.
export const defaultLeagueSeed = 2000;
// Selects the tuning profile for a new league.
export const defaultLeagueTuning = 'standard-v3' satisfies LeagueTuningId;
// Sets the default game rules for a new league.
export const defaultLeagueRules: LeagueRules = {
  regulationInnings: 9,
  designatedHitter: true,
  regularSeasonAutomaticRunner: true,
  postseasonAutomaticRunner: false,
};

// Maps club styles to the batting and pitching adjustments used during generation.
export const clubStyles: Readonly<
  Record<ClubStyle, { batting: BatterProfile; pitching: PitcherProfile }>
> = {
  balanced: { batting: {}, pitching: {} },
  contact: { batting: { contact: 0.18, power: -0.1 }, pitching: {} },
  power: { batting: { contact: -0.1, power: 0.18 }, pitching: {} },
  groundBall: { batting: {}, pitching: { whiff: -0.08, groundBallTendency: 0.18 } },
  strikeout: { batting: {}, pitching: { whiff: 0.18, groundBallTendency: -0.08 } },
};

// Defines the standard generated roster shape and its controlled variation.
export const rosterGeneration = {
  noDedicatedDhChance: 0.15,
  lineupPositions: [
    'CF',
    'SS',
    'RF',
    '1B',
    'DH',
    'LF',
    '3B',
    '2B',
    'C',
  ] as const satisfies readonly Position[],
  leftThrowingPositions: ['1B', 'LF', 'CF', 'RF', 'DH'] as const satisfies readonly Position[],
  secondaryPitches: ['slider', 'curveball', 'changeup'] as const,
  // Replace one secondary pitch in this share of generated arsenals. Gaps are below the fastball in mph.
  pitchVariety: [
    { kind: 'sinker', chance: 0.23, gap: [1, 3] },
    { kind: 'cutter', chance: 0.08, gap: [4, 7] },
    { kind: 'sweeper', chance: 0.045, gap: [9, 13] },
    { kind: 'eephus', chance: 0.0015, gap: [28, 37] },
  ] as const satisfies readonly {
    readonly kind: PitchKind;
    readonly chance: number;
    readonly gap: readonly [number, number];
  }[],
  fieldPositions: ['CF', 'SS', 'RF', '1B', 'LF', '3B', '2B', 'C'] as const,
  benchAssignments: {
    balanced: [
      ['C', '1B'],
      ['SS', '2B', '3B'],
      ['CF', 'LF', 'RF'],
      ['1B', '3B', 'LF'],
    ],
    contact: [['C'], ['SS', '2B', '3B'], ['2B', 'SS', '3B', '1B'], ['CF', 'LF', 'RF']],
    power: [['C'], ['SS', '2B', '3B'], ['RF', 'LF', 'CF'], ['1B', '3B', 'LF']],
    groundBall: [['C'], ['SS', '2B', '3B'], ['CF', 'LF', 'RF'], ['3B', '1B', 'SS', '2B']],
    strikeout: [['C'], ['2B', 'SS', '3B'], ['CF', 'LF', 'RF'], ['1B', '3B', 'LF']],
  } as const satisfies Readonly<Record<ClubStyle, readonly (readonly Position[])[]>>,
  handedness: {
    leftBatterChance: 0.3,
    switchHitterChance: 0.08,
    teamVariation: 0.04,
  },
} as const;
