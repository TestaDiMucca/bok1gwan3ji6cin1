export const traitScale = { minimum: 1, average: 5, maximum: 10 } as const;

// The scale has four steps below average and five above it.
export function traitScore(rating = 0): number {
  const value = Math.max(-1, Math.min(1, rating));
  const span =
    value < 0 ? traitScale.average - traitScale.minimum : traitScale.maximum - traitScale.average;
  return Number((traitScale.average + value * span).toFixed(2));
}

export function traitRating(score: number, previous?: number): number | undefined {
  // Keep an untouched trait exact, including values from older profiles with no stored rating.
  if (score === traitScore(previous)) return previous;
  const span =
    score < traitScale.average
      ? traitScale.average - traitScale.minimum
      : traitScale.maximum - traitScale.average;
  return Number(((score - traitScale.average) / span).toFixed(12));
}
