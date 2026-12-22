import { sprayAngleStep, sprayDepthLimit, sprayDistanceStep } from '#models/visual-stats';
import { randomFor } from '#helpers/generation/selection';

/** Spread each recorded hit within its stored bin, consistently across renders. */
export function sprayPoints(bin: string, count: number) {
  const [sector, depth] = bin.split(':').map(Number);
  return Array.from({ length: count }, (_, index) => {
    const random = randomFor(0, `spray/${bin}/${index}`);
    const angle = -45 + (sector + random()) * sprayAngleStep;
    const lower = Math.min(depth * sprayDistanceStep, sprayDepthLimit - sprayDistanceStep);
    const distance = lower + random() * sprayDistanceStep;
    return { angle, distance };
  });
}
