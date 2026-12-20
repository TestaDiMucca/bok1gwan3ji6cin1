import { DeferredPortrait as PlayerPortrait } from '#components/portraits/deferred-portrait';
import type { CivicGender } from '#models/world/civic';
import {
  civicOutfitColors,
  civicPortraitPool,
  type CivicPortraitRecipe,
} from '#data/portraits/civilian';

export function CivicPortrait({
  recipe,
  label,
  gender,
}: {
  recipe: CivicPortraitRecipe;
  label?: string;
  gender: CivicGender;
}) {
  return (
    <PlayerPortrait
      recipe={recipe}
      pool={civicPortraitPool(gender)}
      label={label}
      colors={civicOutfitColors(recipe)}
      civilian={{
        body: `civic/clothes/${recipe.jersey}.svg`,
        includesNeck: recipe.jersey === 'dress',
        accessory:
          recipe.outfitAccessory === 'none'
            ? undefined
            : `civic/accessories/${recipe.outfitAccessory}.svg`,
        hat: recipe.cap === 'none' ? undefined : `civic/hats/${recipe.cap}.svg`,
      }}
    />
  );
}
