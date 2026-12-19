import type { AgeOverlayStyle } from '#models/artwork';
import { AgeOverlay } from './age-overlay.tsx';
import type { CSSProperties } from 'react';
import {
  hairColors,
  neutralUniform,
  portraitPieces,
  skinTones,
  type PortraitClothing,
  type PortraitColors,
  type PortraitPool,
  type PortraitRecipe,
} from '#data/portraits/catalog';
import { portraitAsset, portraitCatalogs } from '../../assets/portraits/catalog.ts';
import {
  portraitHeight,
  portraitViewBox,
  portraitWidth,
} from '../../assets/portraits/svg-piece.ts';
import '#styles/portraits.css';

export interface PortraitProportions {
  readonly width: number;
  readonly height: number;
}

interface PortraitProps {
  readonly recipe: PortraitRecipe;
  readonly colors?: PortraitColors;
  readonly proportions?: PortraitProportions;
  readonly label?: string;
  readonly ageLines?: AgeOverlayStyle;
  readonly jerseyColor?: string;
  readonly pool?: PortraitPool;
  readonly civilian?: PortraitClothing;
}

export function PlayerPortrait({
  recipe,
  colors = neutralUniform,
  proportions,
  label,
  ageLines,
  jerseyColor,
  pool = 'm',
  civilian,
}: PortraitProps) {
  const [skin, skinShade] = skinTones[recipe.skinTone];
  const [hair, hairShade] = hairColors[recipe.hairColor];
  const palette = {
    '--portrait-skin': skin,
    '--portrait-skin-shade': skinShade,
    '--portrait-hair': hair,
    '--portrait-hair-shade': hairShade,
    '--portrait-primary': colors.primary,
    '--portrait-team-primary': colors.primary,
    '--portrait-jersey-base': '#f8f7f1',
    '--portrait-primary-shade':
      'color-mix(in srgb, var(--portrait-primary) 75%, var(--portrait-ink))',
    '--portrait-secondary': colors.secondary,
    '--portrait-secondary-shade':
      'color-mix(in srgb, var(--portrait-secondary) 73%, var(--portrait-ink))',
  } as CSSProperties;
  const { width, height } = proportions ?? { width: 1, height: 1 };
  const anchorX = portraitWidth / 2;
  const transform = `translate(${anchorX} ${portraitHeight}) scale(${width} ${height}) translate(${-anchorX} ${-portraitHeight})`;
  return (
    <svg
      className="player-portrait"
      data-portrait-pool={pool}
      viewBox={portraitViewBox}
      width={portraitWidth}
      height={portraitHeight}
      style={palette}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <g transform={transform}>
        {portraitPieces(portraitCatalogs[pool], recipe, civilian).map((asset) => (
          <g key={asset}>
            <g
              data-asset={asset}
              style={
                jerseyColor && asset.startsWith('jerseys/')
                  ? ({
                      '--portrait-primary': jerseyColor,
                      '--portrait-primary-shade':
                        'color-mix(in srgb, var(--portrait-primary) 75%, var(--portrait-ink))',
                      '--portrait-jersey-base': jerseyColor,
                      ...(recipe.jersey === '6' && {
                        '--portrait-secondary': jerseyColor,
                        '--portrait-secondary-shade':
                          'color-mix(in srgb, var(--portrait-secondary) 73%, var(--portrait-ink))',
                      }),
                    } as CSSProperties)
                  : undefined
              }
            >
              {portraitAsset(asset, pool)}
            </g>
            {asset.startsWith('faces/') && <AgeOverlay style={ageLines} />}
          </g>
        ))}
      </g>
    </svg>
  );
}
