import { SaxesParser } from 'saxes';
import type { ArtworkKind } from '#models/artwork';
import { ArtworkFormatError } from '#errors/custom-errors';

const svgNamespace = 'http://www.w3.org/2000/svg';
const supported = new Set([
  'g',
  'path',
  'ellipse',
  'circle',
  'rect',
  'polygon',
  'polyline',
  'line',
]);
const geometry = new Set([
  'd',
  'cx',
  'cy',
  'rx',
  'ry',
  'r',
  'x',
  'y',
  'width',
  'height',
  'x1',
  'y1',
  'x2',
  'y2',
  'points',
  'transform',
]);
const styles = new Set([
  'fill',
  'stroke',
  'opacity',
  'fill-rule',
  'fill-opacity',
  'stroke-opacity',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'paint-order',
]);
const palettes = new Set(['primary', 'secondary', 'primaryShade', 'secondaryShade']);
const capPalettes = new Set(['bill', 'billShade']);
const ignored = new Set(['title', 'desc', 'metadata', 'defs', 'sodipodi:namedview']);

export interface SvgOptions {
  readonly primary?: string;
  readonly secondary?: string;
  readonly jerseyPrimary?: string;
  readonly hideCap?: boolean;
  readonly contrastBill?: boolean;
  readonly ignoreUnknownStyles?: boolean;
}

const badSvg = () => {
  throw new ArtworkFormatError(
    'Use a plain, self-contained SVG with basic shapes and solid colors.',
  );
};

function escapeAttribute(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

function attributes(values: Record<string, string>) {
  return Object.entries(values)
    .map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`)
    .join('');
}

function viewBox(value: string | undefined, kind: ArtworkKind) {
  const numbers = value
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    numbers?.length !== 4 ||
    numbers.some((number) => !Number.isFinite(number)) ||
    numbers[2] <= 0 ||
    numbers[3] <= 0
  )
    return badSvg();
  const serialized = numbers.join(' ');
  if (kind === 'portrait' && serialized !== '0 0 112 128')
    throw new ArtworkFormatError('Use a 0 0 112 128 viewBox for a portrait.');
  return serialized;
}

function cleanPaint(value: string) {
  if (/^#[0-9a-f]{3}$/i.test(value))
    return (
      '#' +
      [...value.slice(1)]
        .map((digit) => digit.repeat(2))
        .join('')
        .toLowerCase()
    );
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  if (/^(none|black|white|transparent)$/i.test(value)) return value.toLowerCase();
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(value);
  if (rgb && rgb.slice(1).every((channel) => Number(channel) <= 255)) {
    return (
      '#' +
      rgb
        .slice(1)
        .map((channel) => Number(channel).toString(16).padStart(2, '0'))
        .join('')
    );
  }
  return badSvg();
}

function cleanStyle(key: string, value: string) {
  if (key === 'fill' || key === 'stroke') return cleanPaint(value);
  if (key === 'paint-order') {
    const parts = value.split(/\s+/);
    if (
      value === 'normal' ||
      (parts.length <= 3 &&
        parts.every((part) => ['fill', 'stroke', 'markers'].includes(part)) &&
        new Set(parts).size === parts.length)
    )
      return value;
    return badSvg();
  }
  if (key === 'stroke-dasharray') {
    if (value === 'none' || /^\d*\.?\d+(?:px)?(?:[\s,]+\d*\.?\d+(?:px)?)*$/.test(value))
      return value;
    return badSvg();
  }
  if (/^(?:[\d.]+(?:px)?|evenodd|nonzero|round|butt|square|miter|bevel)$/.test(value)) return value;
  return badSvg();
}

function cleanShape(input: Record<string, string>, ignoreUnknownStyles = false) {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (/^on/i.test(key) || /(?:^|:)href$/i.test(key) || /url\s*\(/i.test(value)) badSvg();
    if (geometry.has(key)) result[key] = value;
    if (styles.has(key)) result[key] = cleanStyle(key, value);
  }
  for (const rule of (input.style ?? '').split(';').filter((value) => value.trim())) {
    const [key, value] = rule.split(':').map((part) => part.trim());
    if (!styles.has(key) && ignoreUnknownStyles) continue;
    if (!styles.has(key) || !value) badSvg();
    result[key] = cleanStyle(key, value);
  }
  return result;
}

function shade(color: string, ratio: number) {
  const ink = [48, 42, 45];
  return (
    '#' +
    (color.slice(1).match(/../g) ?? [])
      .map((channel, index) =>
        Math.round(Number.parseInt(channel, 16) * ratio + ink[index] * (1 - ratio))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

function paletteColor(palette: string, primary: boolean, options: SvgOptions) {
  const color = primary ? options.primary : options.secondary;
  if (!color || !palette.endsWith('Shade')) return color;
  return shade(color, primary ? 0.75 : 0.73);
}

function jerseyPaletteOptions(uniform: string, options: SvgOptions): SvgOptions {
  return uniform === 'jersey' && options.jerseyPrimary
    ? { ...options, primary: options.jerseyPrimary }
    : options;
}

function paintShape(
  input: Record<string, string>,
  kind: ArtworkKind,
  uniform: string,
  options: SvgOptions,
  colors: Map<string, number>,
) {
  const shape = cleanShape(input, options.ignoreUnknownStyles);
  const paletteOptions = jerseyPaletteOptions(uniform, options);
  for (const paint of ['fill', 'stroke']) {
    const original = shape[paint];
    if (original?.startsWith('#'))
      colors.set(original, (colors.get(original) ?? 0) + (paint === 'fill' ? 3 : 1));
    const key = `data-${paint}`;
    const palette = input[key];
    const bill = kind === 'portrait' && uniform === 'cap' && capPalettes.has(palette);
    if (!bill && (!palettes.has(palette) || (kind === 'portrait' && !uniform))) continue;
    shape[key] = palette;
    const primary = bill ? !options.contrastBill : palette.startsWith('primary');
    const color = paletteColor(palette, primary, paletteOptions);
    if (color) shape[paint] = color;
  }
  return shape;
}

type Layer = { name: string; uniform: string; ignored: boolean };

function layerFor(
  name: string,
  input: Record<string, string>,
  parent: Layer | undefined,
  options: SvgOptions,
): Layer {
  const uniform =
    name === 'g' && ['cap', 'jersey'].includes(input['data-uniform'])
      ? input['data-uniform']
      : (parent?.uniform ?? '');
  return {
    name,
    uniform,
    ignored:
      Boolean(parent?.ignored) ||
      ignored.has(name) ||
      (uniform === 'cap' && options.hideCap === true),
  };
}

export function parseArtwork(source: string, kind: ArtworkKind, options: SvgOptions = {}) {
  const pieces: string[] = [];
  const layers: Layer[] = [];
  const colors = new Map<string, number>();
  let nodes = 0;
  const parser = new SaxesParser();
  parser.on('error', badSvg);
  parser.on('doctype', badSvg);
  parser.on('opentag', ({ name, attributes: input }) => {
    const parent = layers.at(-1);
    const layer = layerFor(name, input, parent, options);
    if (++nodes > 3000 || layers.length >= 24) badSvg();
    layers.push(layer);
    if (!parent) {
      if (name !== 'svg' || input.xmlns !== svgNamespace) badSvg();
      pieces.push(
        `<svg xmlns="${svgNamespace}" viewBox="${viewBox(input.viewBox, kind)}"${attributes(cleanShape(input, options.ignoreUnknownStyles))}>`,
      );
    } else if (!layer.ignored) {
      if (!supported.has(name)) badSvg();
      const output = paintShape(input, kind, layer.uniform, options, colors);
      if (input['data-uniform'] === layer.uniform && layer.uniform && name === 'g')
        output['data-uniform'] = layer.uniform;
      pieces.push(`<${name}${attributes(output)}>`);
    }
  });
  parser.on('closetag', () => {
    const layer = layers.pop();
    if (layer && !layer.ignored) pieces.push(`</${layer.name}>`);
  });
  parser.write(source).close();
  if (pieces.length < 4 && !options.hideCap) badSvg();
  return {
    svg: pieces.join(''),
    colors: [...colors]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([key]) => key),
  };
}
