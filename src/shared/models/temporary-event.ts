export interface TemporaryEvent {
  readonly eventType: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export type RosterMove =
  | 'orderUp'
  | 'orderDown'
  | 'lineupPromotion'
  | 'lineupDemotion'
  | 'rotationUp'
  | 'rotationDown'
  | 'rotationPromotion'
  | 'rotationDemotion'
  | 'injuredList';

export type RosterSection = 'lineup' | 'rotation' | 'bench' | 'bullpen' | 'injuredList';

export interface RosterMoveMetadata extends Record<string, unknown> {
  readonly direction: 'up' | 'down';
  readonly fromSection: RosterSection;
  readonly toSection: RosterSection;
  readonly move: RosterMove;
}
