export interface HeadlineLink {
  readonly label: string;
  readonly path: string;
}

export const headlinePageSize = 10;
export type HeadlineScope = 'world' | 'league' | 'all';

export interface Headline {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number;
  readonly links: readonly HeadlineLink[];
}
