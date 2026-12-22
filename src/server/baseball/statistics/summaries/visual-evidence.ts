import type { BattingSide, GameEvent } from '#models/game-result';
import { modeledContactDistanceFeet } from '#helpers/parks/geometry';

import { emptyVisualLine } from './visual-merge.ts';
import {
  sprayAngleStep,
  sprayDepthLimit,
  sprayDistanceStep,
  type VisualEvidence,
  type HitType,
} from '#models/visual-stats';

export function sprayBin(point: { x: number; y: number }): string | undefined {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || point.y <= 0) return;
  const angle = (Math.atan2(point.x, point.y) * 180) / Math.PI;
  if (Math.abs(angle) > 45.000001) return;
  const sector = Math.min(17, Math.max(0, Math.floor((angle + 45) / sprayAngleStep)));
  const depth = Math.min(
    sprayDepthLimit / sprayDistanceStep,
    Math.floor(modeledContactDistanceFeet(point) / sprayDistanceStep),
  );
  return `${sector}:${depth}`;
}

export function createVisualTracker(initial: Record<BattingSide, string>) {
  const pitchers = { ...initial };
  const sides: VisualEvidence = { away: {}, home: {} };
  function line(side: BattingSide, id: string) {
    return (sides[side][id] ??= emptyVisualLine());
  }
  function record(event: GameEvent) {
    for (const change of event.substitutions ?? []) {
      if (change.position === 'P') pitchers[change.team] = change.incomingId;
    }
    if (event.pitch) {
      const side = event.batting === 'away' ? 'home' : 'away';
      const pitcher = event.pitcherId ?? event.fielders?.P ?? pitchers[side];
      pitchers[side] = pitcher;
      const pitches = line(side, pitcher).pitches;
      const pitch = event.pitch;
      const count = (pitches[pitch.kind] ??= {
        count: 0,
        velocityCount: 0,
        velocitySum: 0,
        intentional: 0,
      });
      count.count++;
      count.intentional += Number(Boolean(pitch.intentional));
      if (Number.isFinite(pitch.velocity) && pitch.velocity > 0) {
        count.velocityCount++;
        count.velocitySum += pitch.velocity;
      }
    }
    const play = event.play;
    if (!play || !isHitType(play.outcome)) return;
    const hits = line(event.batting, play.batterId).hits;
    const count = (hits[play.outcome] ??= { count: 0, bins: {} });
    count.count++;
    const point = play.contact ?? event.contact;
    const bin = point && sprayBin(point);
    if (bin) count.bins[bin] = (count.bins[bin] ?? 0) + 1;
  }
  return { record, finish: () => sides };
}

function isHitType(outcome: string): outcome is HitType {
  return ['single', 'double', 'triple', 'homeRun'].includes(outcome);
}
