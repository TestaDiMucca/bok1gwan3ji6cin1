export const awardCategories = [
  'mvp',
  'rookie',
  'pearlPitch',
  'diamondBat',
  'opalGlove',
  'championshipMvp',
  'mostImproved',
  'leagueTrophy',
  'divisionPennant',
  'championshipRing',
  'allStar',
] as const;
export type AwardCategory = (typeof awardCategories)[number];

export const awardNames: Record<AwardCategory, string> = {
  mvp: 'Most Valuable Player',
  rookie: 'Rookie of the Year',
  pearlPitch: 'Pearl Pitch',
  diamondBat: 'Diamond Bat',
  opalGlove: 'Opal Glove',
  championshipMvp: 'Championship MVP',
  mostImproved: 'Most Improved Player',
  leagueTrophy: 'League Trophy',
  divisionPennant: 'Division Pennant',
  championshipRing: 'Championship Ring',
  allStar: 'All-Star',
};

export interface AwardInstance {
  id: string;
  category: AwardCategory;
  seasonId: string;
  seasonName: string;
  seasonNumber?: number;
  leagueId: string;
  leagueName: string;
  teamId?: string;
  teamName?: string;
}
export interface AwardGroup {
  category: AwardCategory;
  count: number;
  recent: AwardInstance[];
}
