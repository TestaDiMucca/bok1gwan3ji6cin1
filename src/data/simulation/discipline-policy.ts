import type { Tactic, TacticPolicy } from '#models/discipline';
import type { LeagueClass } from '#models/league/classification';

// Lower tiers detect a smaller share of actual uses.
const detection: Record<LeagueClass, number> = { moon: 0.12, earth: 0.28, sun: 0.48 };

export const disciplineUse: TacticPolicy['use'] = {
  // Coordination can help a batter recognize a pitch during an opportunity.
  signStealing: 0.12,
  // Equipment effects can occur on selected pitches.
  spitball: 0.16,
  // The game-level benefit lasts throughout the appearance.
  peds: 0.65,
  pineTar: 0.18,
  batDoctoring: 0.14,
};

const effects: Record<Tactic, number> = {
  // Add to recognition, movement, stamina, contact and power respectively.
  signStealing: 0.12,
  spitball: 0.16,
  peds: 0.18,
  pineTar: 0.12,
  batDoctoring: 0.17,
};

export function disciplinePolicy(tier: LeagueClass): TacticPolicy {
  return {
    version: 1,
    detection: detection[tier],
    // Return checks raise the chance of confirming an actual use.
    returnDetection: 0.3,
    use: { ...disciplineUse },
    effect: { ...effects },
    // Limit combined changes to one skill at each decision.
    cap: 0.25,
    // An encouraging manager increases opportunities for eligible batters.
    coordinationMultiplier: 1.6,
  };
}
