import { expect, it } from 'vitest';
import {
  generatePortrait,
  portraitPieces,
  portraitOptions,
  portraitOptionCounts,
  readPortraitCatalog,
} from './catalog.ts';

it('discovers added variants from their filenames and composes their separate pieces', () => {
  const catalog = readPortraitCatalog([
    'eyes/1/piece.svg',
    'eyes/10/piece.svg',
    'eyes/2/piece.svg',
    'eyes/ignore/piece.png',
    'eyes/ignore/back.svg',
    'hair/ignore/piece.svg',
    'accessories/none/piece.svg',
    'hair/1/front.svg',
    'hair/2/front.svg',
    'hair/2/back.svg',
    'faces/1/piece.svg',
    'noses/1/piece.svg',
    'mouths/1/piece.svg',
    'facial-hair/1/piece.svg',
    'accessories/1/piece.svg',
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
    'hair/2/back.svg',
    'faces/1/piece.svg',
    'eyes/10/piece.svg',
    'noses/1/piece.svg',
    'mouths/1/piece.svg',
    'facial-hair/1/piece.svg',
    'hair/2/front.svg',
    'accessories/1/piece.svg',
  ]);
});

it('uses relative variant weights and usually omits accessories', () => {
  const catalog = readPortraitCatalog([
    'eyes/1/piece.svg',
    'eyes/9/piece.svg',
    'accessories/1/piece.svg',
    'accessories/3/piece.svg',
  ]);
  expect(generatePortrait(catalog, () => 0.65)).toMatchObject({ eyes: '1', accessory: 'none' });
  expect(generatePortrait(catalog, () => 0.68)).toMatchObject({ eyes: '9', accessory: 'none' });
  expect(generatePortrait(catalog, () => 0.999)).toMatchObject({ eyes: '9', accessory: '3' });
});
