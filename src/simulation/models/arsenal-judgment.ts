export interface ArsenalJudgment {
  /** Maximum change to hard-pitch weight after a starter faces the order again. */
  readonly laterMix: number;
  /** Maximum reduction in strike intent when pitching around a threat. */
  readonly aroundStrike: number;
  /** Minimum projected batting advantage over the next hitter. */
  readonly threatAdvantage: number;
  /** Maximum proportional change to the ordinary pickoff attempt rate. */
  readonly pickoffScale: number;
  /** Maximum reduction in velocity at full reduced effort, in mph. */
  readonly effortMph: number;
}
