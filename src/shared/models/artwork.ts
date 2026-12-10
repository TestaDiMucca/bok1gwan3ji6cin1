import type { PortraitRecipe } from '#data/portraits/catalog';

export type ArtworkKind = 'logo' | 'portrait';
export const capStyles = ['1', '2'] as const;
export const jerseyStyles = ['1', '2', '3', '4', '5', '6', '7'] as const;

export interface ClubUniform {
  readonly capStyle?: (typeof capStyles)[number];
  readonly jerseyStyle?: (typeof jerseyStyles)[number];
}
export interface UploadedArtwork {
  readonly id: string;
  readonly name: string;
  readonly colors: readonly string[];
}

export interface PlayerArtwork {
  readonly recipe: PortraitRecipe;
  readonly customId?: string;
}

export interface PlayerAppearance {
  readonly ageLines?: AgeOverlayStyle;
  readonly artwork?: PlayerArtwork;
  readonly height?: number;
  readonly weight?: number;
}

export interface UploadSettings {
  readonly bytesUsed: number;
  readonly quotaBytes: number;
  readonly cleanupEnabled: boolean;
  readonly lastCleanup: number | null;
}

export const artworkFileLimit = 1_000_000;

export const ageOverlayStyles = [0, 1, 2, 3, 4, 5] as const;
export type AgeOverlayStyle = (typeof ageOverlayStyles)[number];
