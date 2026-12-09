export function fieldInactiveDelayMs(roundPauseMs: number) {
  return Math.min(2_000, roundPauseMs / 2);
}
