import { expect, it } from 'vitest';
import {
  generatePortrait,
  extendPortraitCatalog,
  fitPortrait,
  portraitPieces,
  portraitOptions,
  portraitOptionCounts,
  readPortraitCatalog,
} from './catalog.ts';

it('discovers added variants from their filenames and composes their separate pieces', () => {
  const catalog = readPortraitCatalog([
    'eyes/1.svg',
    'eyes/10.svg',
    'eyes/2.svg',
    'eyes/ignore/piece.png',
    'eyes/ignore.back.svg',
    'hair/ignore.svg',
    'accessories/none.svg',
    'hair/1.front.svg',
    'hair/2.front.svg',
    'hair/2.back.svg',
    'faces/1.svg',
    'noses/1.svg',
    'mouths/1.svg',
    'facial-hair/1.svg',
    'accessories/1.svg',
  ]);
  expect(portraitOptions(catalog, 'eyes')).toEqual(['1', '2', '10']);
  expect(portraitOptions(catalog, 'hair')).toEqual(['1', '2']);
  expect(portraitOptions(catalog, 'accessory')).toEqual(['none', '1']);
  expect(portraitOptionCounts(catalog)).toMatchObject({
    totalAvailableOptions: 30,
    nonClothingCombinations: 1728,
  });

  const recipe = generatePortrait(catalog, () => 0.99);
  expect(recipe).toMatchObject({ eyes: '10', hair: '2', accessory: '1', skinTone: 'warm' });
  expect(portraitPieces(catalog, recipe)).toEqual([
    'hair/2.back.svg',
    'faces/1.svg',
    'eyes/10.svg',
    'noses/1.svg',
    'mouths/1.svg',
    'facial-hair/1.svg',
    'hair/2.front.svg',
    'accessories/1.svg',
  ]);
});

it('keeps non-player pieces separate and fits selections when changing pools', () => {
  const base = readPortraitCatalog(['hair/15.front.svg', 'faces/1.svg', 'caps/1.svg']);
  const extended = extendPortraitCatalog(base, ['hair/receding.front.svg'], 'non-player/m/');
  expect(portraitOptions(base, 'hair')).toEqual(['15']);
  expect(portraitOptions(extended, 'hair')).toEqual(['15', 'receding']);
  const recipe = { ...generatePortrait(base, () => 0), hair: 'receding' };
  expect(portraitPieces(extended, recipe)).toContain('non-player/m/hair/receding.front.svg');
  expect(fitPortrait(base, recipe).hair).toBe('15');
  expect(() => extendPortraitCatalog(base, ['faces/1.svg'], 'extra/')).toThrow('Duplicate');
});

it('uses relative variant weights and usually omits accessories', () => {
  const catalog = readPortraitCatalog([
    'eyes/1.svg',
    'eyes/9.svg',
    'accessories/1.svg',
    'accessories/3.svg',
  ]);
  expect(generatePortrait(catalog, () => 0.65)).toMatchObject({ eyes: '1', accessory: 'none' });
  expect(generatePortrait(catalog, () => 0.68)).toMatchObject({ eyes: '9', accessory: 'none' });
  expect(generatePortrait(catalog, () => 0.999)).toMatchObject({ eyes: '9', accessory: '3' });
});
