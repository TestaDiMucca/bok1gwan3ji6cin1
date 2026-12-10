import type { ManagerPersonalityPolicy } from '#models/league/manager';

/** Controls manager tendencies, research, and pep talks apart from baseball rules. */
export const managerPersonalityTuning = {
  // Controls how often managers preserve bench players.
  benchConservation: 0.12,
  // Sets the threshold for passive decisions.
  passiveThreshold: 0.16,
  // Sets the threshold for removing a pitcher early.
  shortLeashThreshold: 0.18,
  // Sets how strongly the short-leash tendency affects decisions.
  shortLeashWeight: 0.3,
  // Sets how often managers attempt steals.
  stealIntent: 0.45,
  // Limits how much prior-season research affects decisions.
  researchedSeasonWeight: 0.2,
  // Requires this many plate appearances before using researched stats.
  minimumResearchPA: 40,
  // Sets the chance of a manager giving a pep talk.
  pepTalkChance: 0.45,
  // Sets the effect of a pep talk.
  pepTalkMagnitude: 0.035,
  // Caps the total pep-talk effect in one game.
  pepTalkBudget: 0.18,
  // Sets how much composure changes the pep-talk effect.
  pepTalkComposure: 0.35,
} as const satisfies ManagerPersonalityPolicy;
