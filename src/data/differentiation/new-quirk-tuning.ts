/** Initial effects for the expanded player and manager quirks. */
export const newQuirkTuning = {
  // Lazy fielders lose range and make errors more often than shaky fielders.
  lazySpeed: 0.65,
  lazyError: 1.5,
  starRange: 0.35,
  // A fully attentive Star Glove halves fielding errors.
  starError: 0.5,
  goBigContact: 0.22,
  goBigPower: 0.28,
  overconfidentCold: 0.18,
  civicEffect: 0.18,
  overexertionBoost: 0.08,
  overexertionInjury: 0.012,
  pranksterInjury: 0.006,
  socialChance: 0.45,
  resilientChance: 0.85,
  socialHotChance: 0.35,
  personalInnings: 27,
  toxicCohesion: 0.5,
  uniterCohesion: 0.5,
  toxicMarket: 0.08,
  diligenceRate: 0.65,
  inconsistentMultiplier: 2,
  // Limit the city penalty and the chance of a cold player losing their temper.
  lustfulPerFigure: 0.07,
  lustfulMaximum: 0.3,
  volatileChance: 0.1,
  // Shift pitcher command with runners in scoring position. Composure reduces Jitters.
  jittersCommand: 0.35,
  shutdownCommand: 0.25,
  // Raise steal attempts and safe odds against a slow delivery.
  windupAttempts: 0.75,
  windupSafe: 0.12,
  // Each Downer can end a teammate's hot streak. Target composure reduces the chance.
  downerChance: 0.2,
  // Teammates add a smaller penalty than civic figures, within the same Lustful cap.
  lustfulPerTeammate: 0.015,
  regroupingMinimum: 0.2,
  regroupingMaximum: 0.7,
  managerToxicLeadership: 0.3,
  managerToxicOther: 0.1,
} as const;

export type NewQuirkTuning = { readonly [Key in keyof typeof newQuirkTuning]: number };
