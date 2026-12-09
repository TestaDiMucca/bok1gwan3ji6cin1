import type { MapPoint } from '#models/world-map';

// Accept the straight-line subset of SVG paths without flattening curves or holes.
export function landPath(source: string | undefined): MapPoint[] {
  if (!source || source.length > 8000) throw new Error();
  const token = /[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g;
  const parts = source.match(token) ?? [];
  if (source.replace(token, '').replace(/[\s,]/g, '')) throw new Error();
  let index = 0,
    command = '',
    x = 0,
    y = 0,
    closed = false;
  const points: MapPoint[] = [];
  const number = () => {
    const value = parts[index++];
    if (!value || !/^[-+.\d]/.test(value) || !Number.isFinite(Number(value))) throw new Error();
    return Number(value);
  };
  while (index < parts.length) {
    if (/^[a-zA-Z]$/.test(parts[index])) command = parts[index++];
    if (command === 'z' || command === 'Z') {
      if (index !== parts.length || points.length < 3) throw new Error();
      closed = true;
      break;
    }
    const next = pathStep(command, x, y, points.length, number);
    x = next.x;
    y = next.y;
    command = next.command;
    points.push([x, y]);
    if (points.length > 201) throw new Error();
  }
  if (!closed) throw new Error();
  removeClosingPoint(points);
  return points;
}

function pathStep(command: string, x: number, y: number, count: number, number: () => number) {
  const relative = command === command.toLowerCase();
  switch (command.toUpperCase()) {
    case 'M':
      if (count) throw new Error();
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
      throw new Error();
  }
}

function removeClosingPoint(points: MapPoint[]) {
  const first = points[0];
  const last = points.at(-1);
  if (last && first[0] === last[0] && first[1] === last[1]) points.pop();
}
