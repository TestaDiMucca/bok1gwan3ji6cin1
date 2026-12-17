export interface HomeStreakLeader {
  readonly playerId: string;
  readonly playerName: string;
  readonly teamId: string;
  readonly teamName: string;
  readonly leagueId: string;
  readonly leagueName: string;
  readonly value: number;
}

export interface HomeStreakLeaders {
  readonly ready: boolean;
  readonly hitting: readonly HomeStreakLeader[];
  readonly scorelessPitching: readonly HomeStreakLeader[];
}
