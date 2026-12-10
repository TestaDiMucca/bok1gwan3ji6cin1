import type { MapPoint } from '#models/world-map';

export class LandPathError extends Error {
  readonly location?: { x: number; y: number; width: number; height: number };
  constructor(message: string, location?: { x: number; y: number; width: number; height: number }) {
    super(message);
    this.location = location;
  }
}

// Inkscape traces often combine many closed outlines in one path.
export function landPaths(source: string | undefined): MapPoint[][] {
  if (!source || source.length > 256_000)
    throw new LandPathError('The land path is empty or too large.');
  const starts = [...source.matchAll(/[Mm]/g)].map((match) => match.index!);
  if (starts.length > 64) throw new LandPathError('The map can have at most 64 land outlines.');
  if (!starts.length || source.slice(0, starts[0]).trim())
    throw new LandPathError('The land path must start with a move command.');
  let origin: MapPoint = [0, 0];
  return starts.map((start, index) => {
    const part = source.slice(start, starts[index + 1] ?? source.length);
    const offset = part[0] === 'm' ? origin : [0, 0];
    let points: MapPoint[];
    try {
      points = landPath(part);
    } catch (error) {
      if (error instanceof LandPathError && error.location)
        throw new LandPathError(error.message, {
          ...error.location,
          x: error.location.x + offset[0],
          y: error.location.y + offset[1],
        });
      throw error;
    }
    const translated: MapPoint[] = points.map(([x, y]) => [x + offset[0], y + offset[1]]);
    origin = translated[0];
    return translated;
  });
}

function landPath(source: string): MapPoint[] {
  const token = /[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g;
  const parts = source.match(token) ?? [];
  if (source.replace(token, '').replace(/[\s,]/g, ''))
    throw new LandPathError('The land path contains invalid characters.');
  let index = 0,
    command = '',
    x = 0,
    y = 0,
    closed = false;
  const points: MapPoint[] = [];
  const number = () => {
    const value = parts[index++];
    if (!value || !/^[-+.\d]/.test(value) || !Number.isFinite(Number(value)))
      throw new LandPathError('The land path contains invalid coordinates.');
    return Number(value);
  };
  while (index < parts.length) {
    if (/^[a-zA-Z]$/.test(parts[index])) command = parts[index++];
    if (command === 'z' || command === 'Z') {
      if (index !== parts.length || points.length < 3)
        throw new LandPathError(
          'Each land outline must have at least three points and end with a close command.',
        );
      closed = true;
      break;
    }
    let next: ReturnType<typeof pathStep>;
    try {
      next = pathStep(command, x, y, points.length, number);
    } catch (error) {
      if (error instanceof LandPathError && points.length)
        throw new LandPathError(error.message, { x: x - 12, y: y - 12, width: 24, height: 24 });
      throw error;
    }
    x = next.x;
    y = next.y;
    command = next.command;
    points.push([x, y]);
    if (points.length > 3001)
      throw new LandPathError('Each land outline can have at most 3,000 points.');
  }
  if (!closed)
    throw new LandPathError(
      'Each land outline must be closed.',
      points.length ? { x: x - 12, y: y - 12, width: 24, height: 24 } : undefined,
    );
  removeClosingPoint(points);
  return points;
}

function pathStep(command: string, x: number, y: number, count: number, number: () => number) {
  const relative = command === command.toLowerCase();
  switch (command.toUpperCase()) {
    case 'M':
      if (count) throw new LandPathError('The land path contains an unexpected move command.');
      return { x: number(), y: number(), command: relative ? 'l' : 'L' };
    case 'L': {
      const nx = number(),
        ny = number();
      return { x: relative ? x + nx : nx, y: relative ? y + ny : ny, command };
    }
    case 'H': {
      const nx = number();
      return { x: relative ? x + nx : nx, y, command };
    }
    case 'V': {
      const ny = number();
      return { x, y: relative ? y + ny : ny, command };
    }
    default:
      if (command && 'CcSsQqTtAa'.includes(command))
        throw new LandPathError(
          'Land paths contain curves. Convert them to closed straight-line paths.',
        );
      throw new LandPathError(
        'Land paths can use only move, line, horizontal, vertical, and close commands.',
      );
  }
}

function removeClosingPoint(points: MapPoint[]) {
  const first = points[0];
  const last = points.at(-1);
  if (last && first[0] === last[0] && first[1] === last[1]) points.pop();
}
