import { weightedChoice, type Random } from '#helpers/random';

type TonalPair = readonly [light: string, shade: string];

export const skinTones = {
  porcelain: ['#ffe1cf', '#e6ab93'],
  fair: ['#efc3ac', '#ce937c'],
  beige: ['#e4b297', '#be846b'],
  warm: ['#d39b7b', '#ab6e54'],
  olive: ['#bb8866', '#936447'],
  copper: ['#a27155', '#784b38'],
  brown: ['#81543f', '#5e392d'],
  deep: ['#643f35', '#482920'],
} as const satisfies Record<string, TonalPair>;

export const hairColors = {
  blonde: ['#e5c58b', '#b68a52'],
  wheat: ['#bfa172', '#8b6a43'],
  copper: ['#b9734e', '#804631'],
  auburn: ['#8a5142', '#60322b'],
  chestnut: ['#65483c', '#402f29'],
  ash: ['#77746d', '#504d4b'],
  silver: ['#b7b7b7', '#8c8c8c'],
  espresso: ['#43362f', '#302824'],
  black: ['#333137', '#232228'],
} as const satisfies Record<string, TonalPair>;

export const portraitSlots = {
  face: 'faces',
  eyes: 'eyes',
  nose: 'noses',
  mouth: 'mouths',
  hair: 'hair',
  facialHair: 'facial-hair',
  accessory: 'accessories',
  cap: 'caps',
  jersey: 'jerseys',
} as const;

export type PortraitPool = 'm' | 'f';

export type PortraitSlot = keyof typeof portraitSlots;

export interface PortraitRecipe extends Record<PortraitSlot, string> {
  readonly skinTone: keyof typeof skinTones;
  readonly hairColor: keyof typeof hairColors;
  readonly pool?: PortraitPool;
}

export interface PortraitColors {
  readonly primary: string;
  readonly secondary: string;
}

// Sets the fallback portrait used when a player has no saved appearance.
export const neutralPortrait: PortraitRecipe = {
  face: '1',
  eyes: '1',
  nose: '1',
  mouth: '1',
  hair: '1',
  facialHair: 'none',
  accessory: 'none',
  cap: 'none',
  jersey: '1',
  skinTone: 'warm',
  hairColor: 'chestnut',
};

// Sets the fallback jersey colors when a team has no saved colors.
export const neutralUniform: PortraitColors = { primary: '#58615f', secondary: '#e4d6bb' };

type PieceSection = 'piece' | 'back' | 'front';
type Variant = Partial<Record<PieceSection, string>>;
type Folder = (typeof portraitSlots)[PortraitSlot] | 'necks';
export type PortraitCatalog = ReadonlyMap<Folder, ReadonlyMap<string, Variant>>;

/** Add a separate set of pieces without exposing it to the player catalog. */
export function extendPortraitCatalog(
  base: PortraitCatalog,
  paths: Iterable<string>,
  prefix: string,
): PortraitCatalog {
  const extension = readPortraitCatalog(paths);
  const result = new Map(base);
  for (const [folder, variants] of extension) {
    const combined = new Map(base.get(folder));
    for (const [id, sections] of variants) {
      if (combined.has(id)) throw new Error(`Duplicate portrait variant ${folder}/${id}`);
      combined.set(
        id,
        Object.fromEntries(Object.entries(sections).map(([key, path]) => [key, prefix + path])),
      );
    }
    result.set(folder, combined);
  }
  return result;
}

export function fitPortrait(catalog: PortraitCatalog, recipe: PortraitRecipe): PortraitRecipe {
  const fitted = { ...recipe };
  for (const slot of Object.keys(portraitSlots) as PortraitSlot[]) {
    const options = portraitOptions(catalog, slot);
    if (!options.includes(recipe[slot])) fitted[slot] = options[0] ?? 'none';
  }
  return fitted;
}

const knownFolders = new Set<string>([...Object.values(portraitSlots), 'necks']);
const optionalSlots = new Set<PortraitSlot>(['facialHair', 'accessory', 'cap']);
const filePattern = /^([a-z-]+)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\.(back|front))?\.svg$/;

export function readPortraitCatalog(paths: Iterable<string>): PortraitCatalog {
  const folders = new Map<Folder, Map<string, Variant>>();
  for (const asset of paths) {
    const match = filePattern.exec(asset);
    if (!match) continue;
    const [, folder, id, layer] = match;
    const section = layer ?? 'piece';
    if (!knownFolders.has(folder) || (folder === 'hair') === (section === 'piece') || id === 'none')
      continue;
    const variants = folders.get(folder as Folder) ?? new Map<string, Variant>();
    const variant = variants.get(id) ?? {};
    variant[section as PieceSection] = asset;
    variants.set(id, variant);
    folders.set(folder as Folder, variants);
  }
  return folders;
}

export function portraitOptions(catalog: PortraitCatalog, slot: PortraitSlot): string[] {
  const ids = [...(catalog.get(portraitSlots[slot])?.keys() ?? [])].sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  );
  return optionalSlots.has(slot) ? ['none', ...ids] : ids;
}

/** Counts unique portrait combinations. */
export function portraitOptionCounts(catalog: PortraitCatalog) {
  const slots = Object.keys(portraitSlots) as PortraitSlot[];
  const options = Object.fromEntries(
    slots.map((slot) => [slot, portraitOptions(catalog, slot)]),
  ) as Record<PortraitSlot, string[]>;
  const totalAvailableOptions =
    slots.reduce((total, slot) => total + options[slot].length, 0) +
    Object.keys(skinTones).length +
    Object.keys(hairColors).length;
  const nonClothingCombinations =
    slots
      .filter((slot) => slot !== 'cap' && slot !== 'jersey')
      .reduce((total, slot) => total * options[slot].length, 1) *
    Object.keys(skinTones).length *
    Object.keys(hairColors).length;
  return { totalAvailableOptions, nonClothingCombinations };
}

/** Controls which portrait pieces are more common during random generation. */
export const portraitWeights: Partial<Record<PortraitSlot, Readonly<Record<string, number>>>> = {
  accessory: { none: 40, '3': 0.5, '7': 0.5, '8': 0.35, '11': 0.5, '12': 0.5 },
  eyes: { '9': 0.5, '10': 0.5, '11': 0.5 },
  mouth: { '13': 0.15 },
};

export function pickPortraitOption(slot: PortraitSlot, options: readonly string[], random: Random) {
  const weight = (option: string) => [option, portraitWeights[slot]?.[option] ?? 1] as const;
  const [first, ...rest] = options;
  return weightedChoice([weight(first), ...rest.map(weight)], random());
}

export function generatePortrait(
  catalog: PortraitCatalog,
  random: Random,
  base = neutralPortrait,
): PortraitRecipe {
  const recipe = { ...base };
  for (const slot of Object.keys(portraitSlots) as PortraitSlot[]) {
    const options = portraitOptions(catalog, slot);
    if (options.length) recipe[slot] = pickPortraitOption(slot, options, random);
  }
  return recipe;
}

function piece(
  catalog: PortraitCatalog,
  folder: Folder,
  id: string,
  section: PieceSection = 'piece',
) {
  return catalog.get(folder)?.get(id)?.[section];
}

export interface PortraitClothing {
  body: string;
  hat?: string;
  includesNeck?: boolean;
  accessory?: string;
  extended?: boolean;
}

export function portraitPieces(
  catalog: PortraitCatalog,
  recipe: PortraitRecipe,
  clothing?: PortraitClothing,
): string[] {
  return [
    piece(catalog, 'hair', recipe.hair, 'back'),
    clothing ? clothing.body : piece(catalog, 'jerseys', recipe.jersey),
    clothing?.includesNeck ? undefined : piece(catalog, 'necks', '1'),
    clothing?.accessory,
    piece(catalog, 'faces', recipe.face),
    piece(catalog, 'eyes', recipe.eyes),
    piece(catalog, 'noses', recipe.nose),
    piece(catalog, 'mouths', recipe.mouth),
    piece(catalog, 'facial-hair', recipe.facialHair),
    piece(catalog, 'hair', recipe.hair, 'front'),
    piece(catalog, 'accessories', recipe.accessory),
    clothing?.hat ?? piece(catalog, 'caps', recipe.cap),
  ].filter((asset): asset is string => asset !== undefined);
}
