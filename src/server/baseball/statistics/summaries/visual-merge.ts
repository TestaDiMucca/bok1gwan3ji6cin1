import type { PitchKind } from '#models/pitch-types';
import type { HitType, VisualLine } from '#models/visual-stats';
export function emptyVisualLine(): VisualLine {
  return { pitches: {}, hits: {} };
}
export function mergeVisualLine(target: VisualLine, source: VisualLine) {
  for (const kind of Object.keys(source.pitches) as PitchKind[]) {
    const value = source.pitches[kind]!;
    const count = (target.pitches[kind] ??= {
      count: 0,
      velocityCount: 0,
      velocitySum: 0,
      intentional: 0,
    });
    count.count += value.count;
    count.velocityCount += value.velocityCount;
    count.velocitySum += value.velocitySum;
    count.intentional += value.intentional;
  }
  for (const kind of Object.keys(source.hits) as HitType[]) {
    const value = source.hits[kind]!;
    const count = (target.hits[kind] ??= { count: 0, bins: {} });
    count.count += value.count;
    for (const [bin, n] of Object.entries(value.bins)) count.bins[bin] = (count.bins[bin] ?? 0) + n;
  }
}
