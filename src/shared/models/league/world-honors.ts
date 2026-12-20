export interface WorldHonor {
  readonly cutoff: number;
  readonly category: string;
  readonly playerId: string;
  readonly name: string;
  readonly scopes: readonly string[];
}
export interface HallMember {
  readonly cutoff: number;
  readonly playerId: string;
  readonly name: string;
}
export interface WorldHonors {
  readonly honors: readonly WorldHonor[];
  readonly hall: readonly HallMember[];
}
