import { createElement, type ReactElement } from 'react';

export const portraitWidth = 112;
export const portraitHeight = 128;
export const portraitViewBox = `0 0 ${portraitWidth} ${portraitHeight}`;

const namespace = 'http://www.w3.org/2000/svg';
const shapes = new Set(['g', 'path', 'ellipse', 'circle', 'rect', 'polygon', 'polyline', 'line']);
const geometry = {
  d: 'd',
  cx: 'cx',
  cy: 'cy',
  rx: 'rx',
  ry: 'ry',
  r: 'r',
  x: 'x',
  y: 'y',
  width: 'width',
  height: 'height',
  x1: 'x1',
  y1: 'y1',
  x2: 'x2',
  y2: 'y2',
  points: 'points',
  transform: 'transform',
};
const presentation = {
  opacity: 'opacity',
  'fill-rule': 'fillRule',
  'fill-opacity': 'fillOpacity',
  'stroke-opacity': 'strokeOpacity',
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
};
const colors = {
  ink: '--portrait-ink',
  skin: '--portrait-skin',
  skinShade: '--portrait-skin-shade',
  hair: '--portrait-hair',
  hairShade: '--portrait-hair-shade',
  primary: '--portrait-primary',
  teamPrimary: '--portrait-team-primary',
  jerseyBase: '--portrait-jersey-base',
  primaryShade: '--portrait-primary-shade',
  secondary: '--portrait-secondary',
  secondaryShade: '--portrait-secondary-shade',
  eyeWhite: '--portrait-eye-white',
  iris: '--portrait-iris',
  glint: '--portrait-glint',
};

function presentationValue(element: SVGElement, attribute: string): string | null {
  return element.style.getPropertyValue(attribute) || element.getAttribute(attribute);
}

function addPaint(
  element: SVGElement,
  props: Record<string, string | number>,
  attribute: 'fill' | 'stroke',
) {
  const paint = presentationValue(element, attribute);
  const slot = element.getAttribute(`data-${attribute}`);
  if (paint && /^(none|#[\da-f]{3}|#[\da-f]{6}|rgba?\([\d.,% /]+\))$/i.test(paint))
    props[attribute] = paint;
  if (!slot || !Object.hasOwn(colors, slot)) return;
  const token = colors[slot as keyof typeof colors];
  props[attribute] = `var(${token}${props[attribute] ? `, ${props[attribute]}` : ''})`;
  props[`data-${attribute}`] = slot;
}

function renderShape(element: Element, key: number): ReactElement | null {
  if (element.namespaceURI !== namespace || !shapes.has(element.localName)) return null;
  const shape = element as SVGElement;
  const props: Record<string, string | number> = { key };
  for (const [attribute, prop] of Object.entries(geometry)) {
    const value = element.getAttribute(attribute);
    if (value !== null) props[prop] = value;
  }
  for (const [attribute, prop] of Object.entries(presentation)) {
    const value = presentationValue(shape, attribute);
    if (value !== null) props[prop] = value;
  }
  addPaint(shape, props, 'fill');
  addPaint(shape, props, 'stroke');
  return createElement(element.localName, props, Array.from(element.children, renderShape));
}

export function readSvgPiece(source: string, path: string): readonly (ReactElement | null)[] {
  const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  const viewBox = root
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
    .join(' ');
  if (root.localName !== 'svg' || root.namespaceURI !== namespace || viewBox !== portraitViewBox) {
    throw new Error(`Invalid portrait SVG canvas in ${path}`);
  }
  return Array.from(root.children, renderShape);
}
