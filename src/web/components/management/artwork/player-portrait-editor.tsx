import { artworkCopy as copy } from '#copy/en/artwork';
import { generatePortrait, neutralPortrait } from '#data/portraits/catalog';
import { portraitCopy } from '#copy/en/portraits';
import type { PlayerArtwork } from '#models/artwork';
import { portraitCatalogs } from '../../../assets/portraits/catalog.ts';
import { PortraitAppearance, type ArtworkIdentity } from '#components/portraits/appearance';
import { LayerControls } from '#components/portraits/layer-controls';
import { PortraitEditorLayout } from './portrait-editor-layout.tsx';
import { ArtworkPicker } from './artwork-picker.tsx';

export const neutralPlayerArtwork: PlayerArtwork = { recipe: { ...neutralPortrait, cap: '1' } };

export function PlayerPortraitEditor({
  artwork,
  identity,
  height,
  weight,
  change,
  busy,
}: {
  artwork: PlayerArtwork;
  identity?: ArtworkIdentity;
  height?: number;
  weight?: number;
  change: (artwork: PlayerArtwork) => void;
  busy: (value: boolean) => void;
}) {
  return (
    <PortraitEditorLayout
      preview={
        <PortraitAppearance
          player={{ artwork, height, weight }}
          identity={identity}
          label={copy.portrait}
        />
      }
    >
      {artwork.customId ? null : (
        <>
          <LayerControls
            recipe={artwork.recipe}
            change={(recipe) => change({ ...artwork, recipe })}
            managed
            pool={artwork.recipe.pool ?? 'm'}
            clubJersey={Boolean(identity?.jerseyStyle)}
          />
          <button
            type="button"
            onClick={() => {
              const recipe = generatePortrait(
                portraitCatalogs[artwork.recipe.pool ?? 'm'],
                Math.random,
                artwork.recipe,
              );
              change({
                recipe: {
                  ...recipe,
                  cap: '1',
                  jersey: identity?.jerseyStyle ? artwork.recipe.jersey : recipe.jersey,
                },
              });
            }}
          >
            {portraitCopy.randomize}
          </button>
        </>
      )}
      <fieldset className="portrait-fieldset">
        <legend>{copy.customPortrait}</legend>
        <ArtworkPicker
          kind="portrait"
          current={artwork.customId}
          busy={busy}
          change={(next) => change({ recipe: artwork.recipe, customId: next?.id })}
        />
      </fieldset>
    </PortraitEditorLayout>
  );
}
