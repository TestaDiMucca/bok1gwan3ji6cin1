import type { Count } from '#models/game-result';

/** Rule 9.16(h): only these inherited counts retain the preceding pitcher's walk responsibility. */
export function inheritedWalkOwner(previous: string | undefined, outgoing: string, count?: Count) {
  const retained = count && (count.balls === 3 || (count.balls === 2 && count.strikes < 2));
  return retained ? (previous ?? outgoing) : undefined;
}
