export interface UmpirePolicy {
  readonly version: 1;
  /** Enable timed calls at the bases. Omitted in older frozen games. */
  readonly baseCalls?: true;
  readonly edgeWidth: number;
  readonly argumentEdgeWidth: number;
  readonly missBand: number;
  readonly maxMissChance: number;
  readonly frameWidth: number;
  readonly homeWindowMs: number;
  readonly homeMissChance: number;
  readonly argumentChance: number;
  readonly ejectionChance: number;
  readonly blatantChance: number;
  readonly blatantHomeMs: number;
  readonly adviceLimit: number;
}
