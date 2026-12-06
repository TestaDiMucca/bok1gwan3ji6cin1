/** Each rating is relative to the league baseline, from -1 to +1. Omitted ratings are neutral. */
export interface BatterProfile {
  readonly contact?: number;
  readonly power?: number;
}

export interface PitcherProfile {
  readonly whiff?: number;
  readonly groundBallTendency?: number;
}
