import type { UmpirePolicy } from '#simulation/models/umpire-policy';

// Initial values bound the effect of officiating while allowing close calls to vary.
export const umpirePolicy: UmpirePolicy = {
  version: 1,
  // Apply the same timing-based calls to eligible plays at the bases.
  baseCalls: true,
  // Pitches within this distance of the zone edge can be called inconsistently.
  edgeWidth: 0.22,
  // Use the existing Hothead pitch edge band for arguments.
  argumentEdgeWidth: 0.1,
  // Larger misses remain possible within this distance of the reference zone.
  missBand: 0.5,
  // Cap the chance of a miss outside the ordinary edge band.
  maxMissChance: 0.035,
  // Limit the distance over which catcher receiving can influence a call.
  frameWidth: 0.22,
  // Only legal home races within 100 ms can change.
  homeWindowMs: 100,
  // Bound mistakes at the closest possible home race.
  homeMissChance: 0.16,
  // A Hothead may argue a close call before the ejection draw.
  argumentChance: 0.22,
  ejectionChance: 0.12,
  // Low-composure players rarely argue a clear mistake.
  blatantChance: 0.04,
  // A wrong home ruling this far from the legal timing is a blatant miss.
  blatantHomeMs: 60,
  // Cap staff influence on framing, swing preference and calming an argument.
  adviceLimit: 0.12,
};
