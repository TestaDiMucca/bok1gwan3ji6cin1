// Positive oppositeHand favors the pitch against an opposite-handed batter.
// Target preferences use the pitcher's arm side as positive and strike-zone units.
// Reference speeds are in mph. Trace movement is illustrative and uses strike-zone units.
interface PitchDefinition {
  readonly family: 'fast' | 'breaking' | 'offspeed';
  readonly referenceMph: number;
  readonly oppositeHand: number;
  readonly target: { readonly armSide: number; readonly height: number };
  readonly movement: {
    readonly armSide: number;
    readonly drop: number;
    readonly arc?: number;
    readonly bow?: boolean;
  };
  readonly usage?: number;
  readonly contact?: number;
  readonly groundBall?: number;
}

const definitions = {
  fastball: {
    family: 'fast',
    referenceMph: 93,
    oppositeHand: 0,
    target: { armSide: 0.1, height: 0.35 },
    movement: { armSide: 0.03, drop: 0.04 },
  },
  slider: {
    family: 'breaking',
    referenceMph: 85,
    oppositeHand: -0.2,
    target: { armSide: -0.65, height: -0.4 },
    movement: { armSide: -0.5, drop: 0.15 },
  },
  curveball: {
    family: 'breaking',
    referenceMph: 78,
    oppositeHand: -0.05,
    target: { armSide: -0.2, height: -0.65 },
    movement: { armSide: -0.2, drop: 0.55 },
  },
  changeup: {
    family: 'offspeed',
    referenceMph: 84,
    oppositeHand: 0.25,
    target: { armSide: 0.6, height: -0.5 },
    movement: { armSide: 0.38, drop: 0.33 },
  },
  knuckleball: {
    family: 'offspeed',
    referenceMph: 72,
    oppositeHand: 0,
    target: { armSide: 0, height: -0.1 },
    movement: { armSide: 0.08, drop: 0.12 },
  },
  // A sinker runs toward the throwing arm and favors low targets and ground balls.
  sinker: {
    family: 'fast',
    referenceMph: 92,
    oppositeHand: 0.06,
    target: { armSide: 0.65, height: -0.7 },
    movement: { armSide: 0.36, drop: 0.32, bow: true },
    usage: 0.38,
    contact: -0.02,
    groundBall: 0.12,
  },
  // A cutter stays hard and moves a little toward the glove side.
  cutter: {
    family: 'fast',
    referenceMph: 89,
    oppositeHand: -0.08,
    target: { armSide: -0.6, height: 0.15 },
    movement: { armSide: -0.25, drop: 0.1, bow: true },
    usage: 0.22,
    contact: -0.045,
  },
  // A sweeper moves farther across the plate than a conventional slider.
  sweeper: {
    family: 'breaking',
    referenceMph: 82,
    oppositeHand: -0.28,
    target: { armSide: -0.9, height: -0.25 },
    movement: { armSide: -0.85, drop: 0.2, bow: true },
    usage: 0.2,
    contact: -0.075,
  },
  // An eephus is an occasional high lob that is easier to hit when recognized.
  eephus: {
    family: 'offspeed',
    referenceMph: 60,
    oppositeHand: 0,
    target: { armSide: 0, height: 0.3 },
    movement: { armSide: 0.02, drop: 0.5, arc: 48 },
    usage: 0.015,
    contact: 0.025,
  },
} as const satisfies Record<string, PitchDefinition>;

export type PitchKind = keyof typeof definitions;
export const pitchTypes: Readonly<Record<PitchKind, PitchDefinition>> = definitions;

/** Use the pitch's default weight when the profile has no weight for it. */
export function pitchUsage(kind: PitchKind, configured?: number): number {
  return configured ?? pitchTypes[kind].usage ?? 0.8;
}

// These limits cover slow emergency pitches as well as trained deliveries.
const velocityBounds: Readonly<Record<PitchKind, readonly [number, number]>> = {
  fastball: [45, 105],
  sinker: [45, 105],
  cutter: [45, 105],
  slider: [45, 100],
  sweeper: [45, 100],
  curveball: [45, 100],
  changeup: [45, 100],
  knuckleball: [45, 95],
  eephus: [45, 80],
};

export function pitchVelocityBounds(kind: PitchKind): readonly [number, number] {
  return velocityBounds[kind];
}
