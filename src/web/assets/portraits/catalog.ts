import {
  extendPortraitCatalog,
  readPortraitCatalog,
  type PortraitPool,
} from '#data/portraits/catalog';
import { readSvgPiece } from './svg-piece.ts';

const portraits = import.meta.glob<string>('/assets/defaults/portraits/v1/{m,f,shared}/**/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const portraitRoot = '/assets/defaults/portraits/v1/';
function readPool(pool: PortraitPool | 'shared') {
  const prefix = portraitRoot + pool + '/';
  return new Map(
    Object.entries(portraits)
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, source]) => [path.slice(prefix.length), readSvgPiece(source, path)]),
  );
}
const sharedPieces = readPool('shared');
const pieces = { m: readPool('m'), f: readPool('f') };
export const portraitCatalogs = {
  m: readPortraitCatalog([...sharedPieces.keys(), ...pieces.m.keys()]),
  f: readPortraitCatalog([...sharedPieces.keys(), ...pieces.f.keys()]),
};
export const portraitCatalog = portraitCatalogs.m;

const extensions = import.meta.glob<string>('/assets/defaults/portraits/v1/non-player/*/**/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const extensionPieces = new Map(
  Object.entries(extensions).map(([path, source]) => [
    path.slice(portraitRoot.length),
    readSvgPiece(source, path),
  ]),
);
function extendedCatalog(pool: PortraitPool) {
  const prefix = `non-player/${pool}/`;
  const paths = [...extensionPieces.keys()]
    .filter((path) => path.startsWith(prefix))
    .map((path) => path.slice(prefix.length));
  return extendPortraitCatalog(portraitCatalogs[pool], paths, prefix);
}
export const nonPlayerCatalogs = { m: extendedCatalog('m'), f: extendedCatalog('f') };

const civilianSources = import.meta.glob<string>('/assets/defaults/portraits/v1/civic/**/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const civilianPieces = new Map(
  Object.entries(civilianSources).map(([path, source]) => [
    path.slice(portraitRoot.length),
    readSvgPiece(source, path),
  ]),
);
export function portraitAsset(path: string, pool: PortraitPool = 'm') {
  return (
    pieces[pool].get(path) ??
    sharedPieces.get(path) ??
    civilianPieces.get(path) ??
    extensionPieces.get(path)
  );
}
