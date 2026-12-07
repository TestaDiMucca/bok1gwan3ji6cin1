import type { RangeFieldingTuning } from './fielding-tuning.ts';

export interface V3Tuning {
  readonly range: RangeFieldingTuning;
  readonly maxCommonDelta: number;
  readonly maxStealDelta: number;
  readonly maxRareOdds: number;
  readonly chaseReads: number;
  readonly commandMiss: number;
  readonly insideMissRate: number;
  readonly bodyEdge: number;
  readonly bodyHeight: number;
  readonly buntAttempt: number;
  readonly buntContact: number;
  readonly buntHit: number;
  readonly sacrificeAttempt: number;
  readonly stealSecond: { readonly attempt: number; readonly safe: number };
  readonly stealThird: { readonly attempt: number; readonly safe: number };
}
