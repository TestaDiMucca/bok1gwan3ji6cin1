import type { FieldingPosition } from '#models/exhibition';
import type { ContactKind } from '#models/game-result';
import { neutralFieldingReferenceV1 } from '#data/simulation/fielding-reference-v1';

// Group nearby opportunities so sparse samples can share a correction.
const travelBin = 0.1;
const timeBinMs = 400;
const throwBin = 0.15;

/** Bin travel and throw distance in field-layout units, and available time in milliseconds. */
export function fieldingReferenceKey(
  position: FieldingPosition,
  kind: ContactKind,
  travel: number,
  timeMs: number,
  throwDistance: number,
) {
  return [
    position,
    kind,
    Math.floor(travel / travelBin),
    Math.floor(timeMs / timeBinMs),
    Math.floor(throwDistance / throwBin),
  ].join('/');
}

export function neutralFieldingEstimate(base: number, key: string) {
  const position = key.split('/')[0];
  const correction = neutralFieldingReferenceV1[key] ?? neutralFieldingReferenceV1[position] ?? 0;
  return Math.max(0, Math.min(1, base + correction));
}
