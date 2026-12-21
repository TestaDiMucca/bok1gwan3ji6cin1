import {
  portraitOptions,
  portraitSlots,
  type PortraitCatalog,
  type PortraitColors,
  type PortraitPool,
  type PortraitRecipe,
  type PortraitSlot,
} from './catalog.ts';
import type { CivicGender } from '#models/world/civic';
import { pick } from '#helpers/generation/selection';
import type { Random } from '#helpers/random';

const everydayClothes = [
  'dress-shirt',
  'hoodie',
  'denim-jacket',
  'cardigan',
  'striped-sweater',
] as const;

export const civilianClothes = ['shirt', 'coat', 'suit', 'dress', ...everydayClothes] as const;
export const civilianHats = [
  'none',
  'beanie',
  'fedora',
  'top-hat',
  'cowboy',
  'headphones',
  'headband',
  'beret',
  'bucket-hat',
  'visor',
] as const;
export const civilianAccessories = [
  'none',
  'pendant-necklace',
  'pearl-necklace',
  'chain-necklace',
  'lapel-pin',
  'flower-brooch',
  'bow-tie',
] as const;

export interface CivicPortraitRecipe extends PortraitRecipe {
  outfitAccessory: (typeof civilianAccessories)[number];
  outfitPalette?: CivicOutfitPalette;
}

export const civicOutfitPalettes = {
  teal: ['#47777f', '#f2d69d'],
  russet: ['#7d5146', '#ba9e7b'],
  slate: ['#465369', '#e8dfce'],
  plum: ['#75475d', '#dcae93'],
  sky: ['#9db6c8', '#edf3f4'],
  camel: ['#88674a', '#e7cdab'],
  denim: ['#4f6d8f', '#eee1ca'],
  sage: ['#53736a', '#ded4b7'],
  burgundy: ['#704352', '#e4c6a7'],
} as const;

export type CivicOutfitPalette = keyof typeof civicOutfitPalettes;

const defaultOutfitPalettes: Record<(typeof civilianClothes)[number], CivicOutfitPalette> = {
  shirt: 'teal',
  coat: 'russet',
  suit: 'slate',
  dress: 'plum',
  'dress-shirt': 'sky',
  hoodie: 'camel',
  'denim-jacket': 'denim',
  cardigan: 'sage',
  'striped-sweater': 'burgundy',
};

export function civicOutfitPalette(recipe: CivicPortraitRecipe): CivicOutfitPalette {
  const outfit = civilianClothes.find((id) => id === recipe.jersey);
  return recipe.outfitPalette ?? defaultOutfitPalettes[outfit ?? 'shirt'];
}

export function civicOutfitColors(recipe: CivicPortraitRecipe): PortraitColors {
  const [primary, secondary] = civicOutfitPalettes[civicOutfitPalette(recipe)];
  return { primary, secondary };
}

export function generateCivicOutfitPalette(random: Random, except?: CivicOutfitPalette) {
  const choices = Object.keys(civicOutfitPalettes) as CivicOutfitPalette[];
  return pick(
    choices.filter((palette) => palette !== except),
    random,
  );
}

export const civilianClothing = {
  F: ['coat', 'dress', 'shirt', ...everydayClothes],
  M: ['coat', 'suit', 'shirt', ...everydayClothes],
} as const satisfies Record<CivicGender, readonly (typeof civilianClothes)[number][]>;

export function civicPortraitPool(gender: CivicGender): PortraitPool {
  return gender === 'F' ? 'f' : 'm';
}

export function civilianPortraitOptions(catalog: PortraitCatalog, slot: PortraitSlot) {
  if (slot === 'jersey') return civilianClothes;
  if (slot === 'cap')
    return [...civilianHats, ...portraitOptions(catalog, slot).filter((id) => id !== 'none')];
  return portraitOptions(catalog, slot);
}

export function fitCivilianPortrait(
  catalog: PortraitCatalog,
  recipe: PortraitRecipe & { outfitAccessory?: string; outfitPalette?: CivicOutfitPalette },
): CivicPortraitRecipe {
  const fitted = {
    ...recipe,
    outfitAccessory: civilianAccessories.find((id) => id === recipe.outfitAccessory) ?? 'none',
  };
  for (const slot of Object.keys(portraitSlots) as PortraitSlot[]) {
    const options = civilianPortraitOptions(catalog, slot);
    if (!options.some((id) => id === recipe[slot])) fitted[slot] = options[0];
  }
  return fitted;
}
