import type { BattedBall } from '#models/game-result';

/** Read the primary opportunity without changing the official defensive route. */
export function fieldingEvidence(contact: BattedBall | undefined) {
  if (contact?.fieldingOpportunity) return contact.fieldingOpportunity;
  const fielding = contact?.fielding;
  if (fielding?.opportunity)
    return { fielder: fielding.fielder, opportunity: fielding.opportunity };
}
