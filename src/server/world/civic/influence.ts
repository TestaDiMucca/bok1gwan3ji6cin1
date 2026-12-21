import { randomFor, randomInteger } from '#helpers/generation/selection';
import type { CivicInfluenceLevel } from '#models/world/civic';

export function civicInfluence(seed: number, id: string): number {
  return randomInteger(randomFor(seed, `civic/influence/${id}`), 1, 100);
}

export function civicInfluenceLevel(score: number): CivicInfluenceLevel {
  // Divide the 1–100 score into three bands for spectator views.
  if (score >= 67) return 'high';
  if (score >= 34) return 'medium';
  return 'low';
}
