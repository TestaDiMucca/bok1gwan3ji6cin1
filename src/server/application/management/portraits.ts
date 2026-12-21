import {
  civilianAccessories,
  civilianPortraitOptions,
  civicPortraitPool,
  civicOutfitPalettes,
  fitCivilianPortrait,
  type CivicOutfitPalette,
  type CivicPortraitRecipe,
} from '#data/portraits/civilian';
import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import {
  generatePortrait,
  extendPortraitCatalog,
  hairColors,
  portraitOptions,
  portraitSlots,
  readPortraitCatalog,
  skinTones,
  type PortraitCatalog,
  type PortraitRecipe,
  type PortraitPool,
  type PortraitSlot,
} from '#data/portraits/catalog';
import { pick, randomFor } from '#helpers/generation/selection';
import type { CivicGender } from '#models/world/civic';
import type { PlayerArtwork } from '#models/artwork';
import { generationLocales } from '#models/generation-locales';
import { artworkSelection } from '#server/application/management/artwork/artwork';
import { invalid, object } from './errors.ts';

function readPool(pool: PortraitPool | 'shared') {
  const cwd = fileURLToPath(
    new URL(`../../../../assets/defaults/portraits/v1/${pool}/`, import.meta.url),
  );
  return globSync('*/*.svg', { cwd });
}
function loadCatalog(pool: PortraitPool) {
  return readPortraitCatalog([...readPool('shared'), ...readPool(pool)]);
}

const catalogs = {
  m: loadCatalog('m'),
  f: loadCatalog('f'),
};

function loadNonPlayerCatalog(pool: PortraitPool) {
  const cwd = fileURLToPath(
    new URL('../../../../assets/defaults/portraits/v1/non-player/', import.meta.url),
  );
  const paths = globSync(`${pool}/*/*.svg`, { cwd }).map((path) => path.slice(pool.length + 1));
  return extendPortraitCatalog(catalogs[pool], paths, `non-player/${pool}/`);
}
const nonPlayerCatalogs = { m: loadNonPlayerCatalog('m'), f: loadNonPlayerCatalog('f') };

export function defaultNonPlayerPortrait(id: string): PortraitRecipe {
  const pool = pick(['m', 'f'] as const, randomFor(2000, `non-player-pool/${id}`));
  return generatedNonPlayerPortrait(id, pool);
}

export function generatedNonPlayerPortrait(id: string, pool: PortraitPool): PortraitRecipe {
  const base = defaultArtwork(id, 'en-US', pool).recipe;
  return {
    ...base,
    pool,
    cap: 'none',
    hair: generatePortrait(nonPlayerCatalogs[pool], randomFor(2000, `non-player-hair/${id}`)).hair,
  };
}

const slots = Object.keys(portraitSlots) as PortraitSlot[];
const skin = Object.keys(skinTones) as PortraitRecipe['skinTone'][];
const hair = Object.keys(hairColors) as PortraitRecipe['hairColor'][];

// Every locale retains a chance to draw from the complete palette.
const paletteRanges: Partial<Record<string, [number, number, number, number]>> = {
  'en-US': [0, 5, 0, 7],
  'es-MX': [2, 7, 3, 7],
  'pt-BR': [1, 7, 2, 7],
  fr: [0, 5, 0, 6],
  de: [0, 4, 0, 5],
  it: [0, 5, 2, 7],
  'en-IN': [2, 7, 5, 7],
  'en-NG': [4, 7, 5, 7],
  ja: [1, 5, 4, 7],
  ko: [0, 5, 4, 7],
  vi: [2, 6, 5, 7],
  zh: [1, 6, 4, 7],
  fi: [0, 4, 0, 5],
  'yue-HK': [1, 6, 4, 7],
  'yue-MO': [1, 6, 4, 7],
  'es-VE': [2, 7, 3, 7],
  'es-CO': [2, 7, 3, 7],
};

export function portraitLocale(id: string, existing: unknown) {
  return (
    generationLocales.find((locale) => locale === existing) ??
    pick(generationLocales, randomFor(2000, `portrait-locale/${id}`))
  );
}

export function defaultArtwork(
  id: string,
  locale: string,
  pool: PortraitPool = 'm',
): PlayerArtwork {
  const rng = randomFor(2000, `portrait-palette/${id}`);
  const [skinMin, skinMax, hairMin, hairMax] = (rng() < 0.15
    ? undefined
    : paletteRanges[locale]) ?? [0, 7, 0, 7];
  const recipe = generatePortrait(catalogs[pool], randomFor(2000, `portrait-layers/${id}`));
  return {
    recipe: {
      ...recipe,
      ...(pool === 'f' && { pool }),
      cap: '1',
      skinTone: pick(skin.slice(skinMin, skinMax + 1), rng),
      hairColor: pick(hair.slice(hairMin, hairMax + 1), rng),
    },
  };
}

export function defaultMeasurements(id: string) {
  const rng = randomFor(2000, `portrait-build/${id}`);
  const height = Math.round(183 + (rng() + rng() - 1) * 17);
  const weight = Math.round(86 + (height - 183) * 0.5 + (rng() + rng() - 1) * 27);
  return { height, weight };
}

export function fillPortraitDefaults(id: string, profile: Record<string, unknown>): boolean {
  const locale = portraitLocale(id, profile.locale);
  const changed = locale !== profile.locale || !profile.portrait;
  profile.locale = locale;
  profile.portrait ??= defaultArtwork(id, locale, profile.gender === 'F' ? 'f' : 'm');
  return changed;
}

export function validatedArtwork(
  db: DatabaseSync,
  input: unknown,
  fallback: unknown,
): PlayerArtwork | undefined {
  if (input == null) return fallback as PlayerArtwork | undefined;
  const { recipe: value, customId } = object(input);
  const inputRecipe = object(value);
  const rawPool = inputRecipe.pool;
  if (rawPool !== undefined && rawPool !== 'm' && rawPool !== 'f')
    invalid('Choose a valid portrait pool.');
  const pool: PortraitPool | undefined = rawPool === 'f' ? 'f' : rawPool === 'm' ? 'm' : undefined;
  const recipe = {
    ...validatedPortraitRecipe(inputRecipe, undefined, pool),
    ...(pool && { pool }),
  };
  const selected = artworkSelection(db, 'portrait', customId);
  return { recipe, ...(selected && { customId: selected }) };
}

export function validatedNonPlayerPortrait(value: unknown): PortraitRecipe {
  const recipe = object(value);
  const pool = recipe.pool ?? 'm';
  if (pool !== 'm' && pool !== 'f') invalid('Choose a valid portrait pool.');
  const catalog = nonPlayerCatalogs[pool];
  const invalidSlot = slots.find(
    (slot) => !portraitOptions(catalog, slot).includes(String(recipe[slot])),
  );
  if (invalidSlot) invalid(`Choose a valid portrait ${invalidSlot}.`);
  // Validate palettes and the remaining fields using the common validator.
  return { ...portraitRecipeValues(recipe), pool };
}

export function readableCivicPortrait(
  gender: CivicGender,
  recipe: PortraitRecipe & { outfitAccessory?: string; outfitPalette?: CivicOutfitPalette },
) {
  return fitCivilianPortrait(catalogForRecipe(recipe, gender).catalog, recipe);
}

export function validatedCivicPortrait(value: unknown, gender: CivicGender): CivicPortraitRecipe {
  const recipe = object(value);
  const selected = recipe.outfitAccessory === undefined ? 'none' : recipe.outfitAccessory;
  const outfitAccessory = civilianAccessories.find((id) => id === selected);
  if (!outfitAccessory) invalid('Choose a valid outfit accessory.');
  const outfitPalette = recipe.outfitPalette;
  if (
    outfitPalette !== undefined &&
    (typeof outfitPalette !== 'string' || !Object.hasOwn(civicOutfitPalettes, outfitPalette))
  )
    invalid('Choose a valid outfit color.');
  return {
    ...validatedPortraitRecipe(recipe, gender),
    outfitAccessory,
    ...(outfitPalette !== undefined && { outfitPalette: outfitPalette as CivicOutfitPalette }),
  };
}

function validatedPortraitRecipe(
  value: unknown,
  gender?: CivicGender,
  pool?: PortraitPool,
): PortraitRecipe {
  const recipe = object(value);
  const { invalidSlot } = catalogForRecipe(recipe, gender, pool);
  if (invalidSlot) invalid(`Choose a valid portrait ${invalidSlot}.`);
  return portraitRecipeValues(recipe);
}

function portraitRecipeValues(recipe: Record<string, unknown>): PortraitRecipe {
  if (
    typeof recipe.skinTone !== 'string' ||
    !Object.hasOwn(skinTones, recipe.skinTone) ||
    typeof recipe.hairColor !== 'string' ||
    !Object.hasOwn(hairColors, recipe.hairColor)
  )
    invalid('Choose an available portrait palette.');
  const { skinTone, hairColor } = recipe;
  const layers = Object.fromEntries(slots.map((slot) => [slot, recipe[slot]]));
  return { ...layers, skinTone, hairColor } as PortraitRecipe;
}

function catalogForRecipe(
  recipe: Partial<Record<PortraitSlot, unknown>>,
  gender?: CivicGender,
  selectedPool?: PortraitPool,
) {
  const pool = selectedPool ?? (gender ? civicPortraitPool(gender) : 'm');
  let catalog = gender ? nonPlayerCatalogs[pool] : catalogs[pool];
  let invalidSlot = unavailableSlot(catalog, recipe, gender);
  // The browser can discover artwork added after the server or writer starts.
  if (invalidSlot) {
    catalog = gender ? loadNonPlayerCatalog(pool) : (catalogs[pool] = loadCatalog(pool));
    invalidSlot = unavailableSlot(catalog, recipe, gender);
  }
  return { catalog, invalidSlot };
}

function unavailableSlot(
  catalog: PortraitCatalog,
  recipe: Partial<Record<PortraitSlot, unknown>>,
  gender?: CivicGender,
) {
  return slots.find((slot) => {
    const options = gender
      ? civilianPortraitOptions(catalog, slot)
      : portraitOptions(catalog, slot);
    return !options.some((option) => option === recipe[slot]);
  });
}
