import type { BattingSide } from './game-result.ts';
import type { PitchKind } from './pitch-types.ts';

export type HitType = 'single' | 'double' | 'triple' | 'homeRun';
export interface PitchCount {
  count: number;
  velocityCount: number;
  velocitySum: number;
  intentional: number;
}
export interface HitCount {
  count: number;
  bins: Record<string, number>;
}
export interface VisualLine {
  pitches: Partial<Record<PitchKind, PitchCount>>;
  hits: Partial<Record<HitType, HitCount>>;
}
export type VisualEvidence = Record<BattingSide, Record<string, VisualLine>>;

// Five-degree bins keep spray charts readable without storing individual contacts.
export const sprayAngleStep = 5;
// Twenty-five-foot bins preserve depth differences at a bounded storage cost.
export const sprayDistanceStep = 25;
// Contacts at or beyond this distance share an overflow bin.
export const sprayDepthLimit = 450;

export interface VisualScope {
  seasonId: string;
  season: string;
  league: string;
  phase: 'regular' | 'postseason';
  line: VisualLine;
  totalHits: Partial<Record<HitType, number>>;
}
export interface PlayerVisualStats {
  scopes: VisualScope[];
}
