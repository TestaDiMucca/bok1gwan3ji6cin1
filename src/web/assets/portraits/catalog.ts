import { readPortraitCatalog } from '#data/portraits/catalog';
import { readSvgPiece } from './svg-piece.ts';

const portraits = import.meta.glob<string>('/assets/defaults/portraits/v1/m/**/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const pieces = new Map(
  Object.entries(portraits).map(([path, source]) => {
    const asset = path.slice('/assets/defaults/portraits/v1/m/'.length);
    return [asset, readSvgPiece(source, path)];
  }),
);
export const portraitCatalog = readPortraitCatalog(pieces.keys());

export function portraitAsset(path: string) {
  return pieces.get(path);
}
