import type { ManagerPersonalityPolicy } from '#models/league/manager';
import type { ManagerQuirkTuning } from '#models/manager-quirks';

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

/** Provides default behavior tuning for manager quirks. */
export const defaultManagerQuirkTuning = {
  smallBaller: {
    // Raises the chance of a situational bunt.
    buntAttemptMultiplier: 1.5,
    // Raises the chance of a steal attempt.
    stealAttemptMultiplier: 1.5,
  },
  mediator: { ejectionNegationChance: 0.4 },
  hothead: { managerEjectionChance: 0.4 },
  tinker: {
    basePinchHitChance: 0.25,
    pinchHitChanceMultiplier: 2,
    fullBenchBonus: 0.25,
    noDhMultiplier: 0.5,
  },
  starterProtection: {
    penultimateInningThresholdBonus: 0.25,
    finalInningThresholdBonus: 0.5,
  },
  wildcard: { modifierChanceMultiplier: 1.2 },
} as const satisfies ManagerQuirkTuning;

export const smallBallerTuning = defaultManagerQuirkTuning;
