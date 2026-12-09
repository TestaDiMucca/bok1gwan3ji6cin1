export function boundedRating(value = 0): number {
  if (!Number.isFinite(value)) throw new Error('Player ratings must be finite.');
  return Math.max(-1, Math.min(1, value));
}

export function shiftProbability(baseline: number, delta: number, limit: number): number {
  return Math.max(0, Math.min(1, baseline + Math.max(-limit, Math.min(limit, delta))));
}

export function shiftRareOdds(baseline: number, adjustment: number, limit: number): number {
  const multiplier = limit ** boundedRating(adjustment);
  return (baseline * multiplier) / (1 - baseline + baseline * multiplier);
}
