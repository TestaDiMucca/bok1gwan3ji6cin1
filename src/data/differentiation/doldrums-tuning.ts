// Controls the temporary effects of low motivation in a game.
export const doldrumsTuning = {
  // Maximum composure removes 90 percent of the individual effect and application chance.
  composureResistance: 0.9,
  // Minimum resistance by league tier.
  resistance: { moon: 0, earth: 0.1, sun: 0.2 },
  // A Doldrums roll lasts one regulation game.
  innings: 9,
  // Free swinging increases takes of balls as swings and reduces contact.
  swing: 0.09,
  chase: 0.14,
  contact: 0.1,
  // Ground-ball running speed and fielding penalties scale with strength.
  speed: 0.65,
  fieldingError: 1.5,
} as const;

export type DoldrumsTuning = {
  readonly composureResistance: number;
  readonly resistance: Readonly<Record<'moon' | 'earth' | 'sun', number>>;
  readonly innings: number;
  readonly swing: number;
  readonly chase: number;
  readonly contact: number;
  readonly speed: number;
  readonly fieldingError: number;
};
