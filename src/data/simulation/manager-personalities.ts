import type { ManagerPersonalityPolicy } from '#models/league/manager';

/** Initial bounded personality strengths; calibrated independently of baseball rules. */
export const managerPersonalityTuning = {
  benchConservation: 0.12,
  passiveThreshold: 0.16,
  shortLeashThreshold: 0.18,
  shortLeashWeight: 0.3,
  stealIntent: 0.45,
  researchedSeasonWeight: 0.2,
  minimumResearchPA: 40,
  pepTalkChance: 0.45,
  pepTalkMagnitude: 0.035,
  pepTalkBudget: 0.18,
  pepTalkComposure: 0.35,
} as const satisfies ManagerPersonalityPolicy;
