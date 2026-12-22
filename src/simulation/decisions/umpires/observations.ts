import type { UmpireCall, UmpireZone } from '#models/umpire';

const edges = ['left', 'right', 'bottom', 'top'] as const;
// Require enough edge calls before advising staff about an observed zone.
const minimumEdgeCalls = 20;
// Keep inferred shifts small and shrink them toward the reference zone.
const observedShiftScale = 0.12;
const maximumObservedShift = 0.08;
export type ZoneEvidence = Record<(typeof edges)[number], [number, number]>;

export function zoneEvidence(calls: readonly UmpireCall[], edgeWidth: number): ZoneEvidence {
  const evidence: ZoneEvidence = { left: [0, 0], right: [0, 0], bottom: [0, 0], top: [0, 0] };
  for (const call of calls) {
    if (call.kind !== 'pitch' || Math.abs(call.margin) > edgeWidth) continue;
    const distances = {
      left: Math.abs(call.x + 1),
      right: Math.abs(call.x - 1),
      bottom: Math.abs(call.y + 1),
      top: Math.abs(call.y - 1),
    };
    const edge = edges.reduce((a, b) => (distances[a] <= distances[b] ? a : b));
    evidence[edge][0] +=
      Number(call.ruling === 'calledStrike') - Number(call.reference === 'calledStrike');
    evidence[edge][1]++;
  }
  return evidence;
}

export function zoneFromEvidence(evidence: ZoneEvidence): UmpireZone | undefined {
  if (edges.reduce((n, edge) => n + evidence[edge][1], 0) < minimumEdgeCalls) return;
  // Shrink each observed edge toward the reference until it has enough calls.
  const shift = (edge: (typeof edges)[number]) =>
    Math.max(
      -maximumObservedShift,
      Math.min(
        maximumObservedShift,
        (evidence[edge][0] / (evidence[edge][1] + minimumEdgeCalls)) * observedShiftScale,
      ),
    );
  return {
    left: -1 - shift('left'),
    right: 1 + shift('right'),
    bottom: -1 - shift('bottom'),
    top: 1 + shift('top'),
  };
}

export function umpireObservations(prior: UmpireZone | undefined, width: number) {
  const evidence = zoneEvidence([], width);
  if (prior)
    for (const edge of edges) {
      const reference = edge === 'left' || edge === 'bottom' ? -1 : 1;
      const direction = reference < 0 ? -1 : 1;
      evidence[edge] = [
        (((prior[edge] - reference) * direction) / observedShiftScale) * minimumEdgeCalls * 2,
        minimumEdgeCalls,
      ];
    }
  return {
    observe(call: UmpireCall) {
      const next = zoneEvidence([call], width);
      for (const edge of edges) {
        evidence[edge][0] += next[edge][0];
        evidence[edge][1] += next[edge][1];
      }
    },
    zone: () => zoneFromEvidence(evidence) ?? prior,
  };
}
