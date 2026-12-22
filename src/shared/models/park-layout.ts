export const parkFamilies = [
  'wooden',
  'jewelBox',
  'multipurpose',
  'contemporary',
  'custom',
] as const;
export type ParkFamily = (typeof parkFamilies)[number];
export const boundaryTypes = ['wall', 'fence', 'treeline', 'open'] as const;
export type ParkBoundaryType = (typeof boundaryTypes)[number];
export const parkMaterials = ['neutral', 'wood', 'masonry', 'padding', 'ivy'] as const;
export type ParkMaterial = (typeof parkMaterials)[number];
export type ParkSurface = 'grass' | 'turf';

export interface ParkSection {
  readonly from: number;
  readonly to: number;
  readonly type: ParkBoundaryType;
  readonly material: ParkMaterial;
  /** Omit to inherit the saved directional wall height. */
  readonly height?: number;
  /** Enable lodging only on ivy sections with a supported award. */
  readonly ivyAward?: 2;
}

export interface ParkLayout {
  readonly version: 1;
  readonly family: ParkFamily;
  readonly seed: string;
  readonly generation: 1;
  readonly variant?: number;
  readonly backdrop: 'seating' | 'trees' | 'none';
  /** Use the saved directional heights for parks migrated from the old layout. */
  readonly legacyWalls?: true;
  readonly legacyLumpy?: true;
  readonly anchors?: { readonly leftCenter: number; readonly rightCenter: number };
  /** Foul space in feet, measured from the foul lines and behind home plate. */
  readonly foul: { readonly left: number; readonly right: number; readonly backstop: number };
  readonly sections: readonly ParkSection[];
}

export interface ParkSurfaceState {
  readonly type: ParkSurface;
  readonly condition: number;
}
