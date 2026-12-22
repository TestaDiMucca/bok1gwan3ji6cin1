import {
  boundaryTypes,
  parkFamilies,
  parkMaterials,
  type ParkLayout,
  type ParkSurfaceState,
} from '#models/park-layout';
import { invalid, object } from '#server/application/management/errors';

function number(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    invalid(`Enter a valid ${label}.`);
  return value;
}

export function parseParkLayout(input: unknown): ParkLayout | undefined {
  if (input === undefined) return;
  const row = object(input);
  if (
    row.version !== 1 ||
    row.generation !== 1 ||
    typeof row.seed !== 'string' ||
    !row.seed ||
    row.seed.length > 300 ||
    !parkFamilies.includes(row.family as ParkLayout['family']) ||
    !['seating', 'trees', 'none'].includes(String(row.backdrop))
  )
    invalid('Choose a valid park layout.');
  const foul = object(row.foul);
  const limits = {
    left: number(foul.left, 10, 150, 'left foul space'),
    right: number(foul.right, 10, 150, 'right foul space'),
    backstop: number(foul.backstop, 15, 150, 'backstop distance'),
  };
  const anchors = row.anchors === undefined ? undefined : object(row.anchors);
  const alley = anchors && {
    leftCenter: number(anchors.leftCenter, 250, 500, 'left-center distance'),
    rightCenter: number(anchors.rightCenter, 250, 500, 'right-center distance'),
  };
  const sections = parseSections(row.sections);
  if (row.variant !== undefined && (!Number.isSafeInteger(row.variant) || Number(row.variant) < 0))
    invalid('Choose a valid generation variant.');
  return {
    version: 1,
    generation: 1,
    seed: row.seed,
    ...(row.variant !== undefined && { variant: Number(row.variant) }),
    family: row.family as ParkLayout['family'],
    backdrop: row.backdrop as ParkLayout['backdrop'],
    foul: limits,
    sections,
    ...(alley && { anchors: alley }),
    ...(row.legacyWalls === true && { legacyWalls: true as const }),
    ...(row.legacyLumpy === true && { legacyLumpy: true as const }),
  };
}

export function parseParkSurface(input: unknown): ParkSurfaceState | undefined {
  if (input === undefined) return;
  const row = object(input);
  if (row.type !== 'grass' && row.type !== 'turf') invalid('Choose a valid playing surface.');
  const condition = number(row.condition, 0, 100, 'surface condition');
  return { type: row.type, condition };
}

function parseSections(input: unknown): ParkLayout['sections'] {
  if (!Array.isArray(input) || !input.length || input.length > 16)
    invalid('Choose valid boundary sections.');
  let previous = -45;
  const sections = input.map((value) => {
    const section = object(value);
    const from = number(section.from, -45, 45, 'section start');
    const to = number(section.to, -45, 45, 'section end');
    if (
      from !== previous ||
      to <= from ||
      !boundaryTypes.includes(section.type as never) ||
      !parkMaterials.includes(section.material as never) ||
      (section.ivyAward !== undefined && (section.material !== 'ivy' || section.ivyAward !== 2))
    )
      invalid('Boundary sections must connect from left to right.');
    previous = to;
    return {
      from,
      to,
      type: section.type as ParkLayout['sections'][number]['type'],
      material: section.material as ParkLayout['sections'][number]['material'],
      ...(section.height !== undefined && {
        height: number(
          section.height,
          section.type === 'wall' || section.type === 'fence' ? 1 : 0,
          80,
          'boundary height',
        ),
      }),
      ...(section.ivyAward === 2 && { ivyAward: 2 as const }),
    };
  });
  if (previous !== 45) invalid('Boundary sections must reach both foul poles.');
  return sections;
}
