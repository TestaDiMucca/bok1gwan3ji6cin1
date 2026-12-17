export const recordGroups = {
  teamCareer: ['winStreak', 'lossStreak', 'inningRuns'],
  teamSeason: ['teamWins', 'teamLosses', 'teamRuns', 'teamRunsAllowed'],
  playerCareer: [
    'hittingStreak',
    'reachingStreak',
    'scorelessStreak',
    'qualityStreak',
    'awards',
    'championships',
    'grandSlams',
    'fourHitGames',
  ],
  playerSeason: [
    'hits',
    'homeRuns',
    'rbi',
    'battingStrikeouts',
    'pitchingStrikeouts',
    'outs',
    'appearances',
  ],
  game: [
    'gameHomeRuns',
    'gameRuns',
    'gameHits',
    'gameStrikeouts',
    'gameSteals',
    'gameErrors',
    'gameInnings',
  ],
} as const;

export type RecordGroup = keyof typeof recordGroups;
export type RecordKind = (typeof recordGroups)[RecordGroup][number];
export type RecordTier = 'sun' | 'earth' | 'moon';

export interface RecordLeader {
  readonly kind: RecordKind;
  readonly value: number;
  readonly subject: {
    readonly type: 'player' | 'team' | 'game';
    readonly id: string;
    readonly name: string;
  };
  readonly leagueId: string;
  readonly teamId?: string;
  readonly identity?: {
    readonly logoId?: string | null;
    readonly color?: string;
    readonly primaryColor?: string;
    readonly secondaryColor?: string;
  };
  readonly seasonName?: string;
  readonly seasonNumber?: number;
}

export type RecordResponse =
  | { readonly status: 'preparing' }
  | { readonly status: 'ready'; readonly records: readonly RecordLeader[] };
