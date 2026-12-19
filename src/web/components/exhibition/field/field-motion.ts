import type { FieldPoint } from '#models/game-result';

export interface ContactTrail {
  readonly path: string;
  readonly start: number;
  readonly duration: number;
  readonly afterContact?: {
    readonly path: string;
    readonly start: number;
    readonly duration: number;
  };
  readonly bounce?: MotionStep;
}

export interface MotionStep {
  readonly at: number;
  readonly point: FieldPoint;
  readonly control?: FieldPoint;
}

export interface MotionTrack {
  readonly start: FieldPoint;
  readonly steps: readonly MotionStep[];
}

export function motionGeometry({ start, steps }: MotionTrack) {
  const end = steps.at(-1)?.point ?? start;
  const duration = steps.at(-1)?.at ?? 0;
  const times = [0];
  const distances = [0];
  let path = 'M0 0';
  let previous = start;

  for (const { at, point, control } of steps) {
    const distance = control
      ? quadraticLength(previous, control, point)
      : separation(previous, point);
    times.push(at);
    distances.push((distances.at(-1) ?? 0) + distance);
    path += control
      ? ` Q${relative(control, start)} ${relative(point, start)}`
      : ` L${relative(point, start)}`;
    previous = point;
  }

  const length = distances.at(-1) ?? 0;
  if (duration === 0 || length === 0) return { end, motion: null };
  return {
    end,
    motion: {
      path,
      duration,
      keyTimes: times.map((time) => time / duration).join(';'),
      keyPoints: distances.map((distance) => distance / length).join(';'),
    },
  };
}

function relative({ x, y }: FieldPoint, start: FieldPoint): string {
  return `${x - start.x} ${y - start.y}`;
}

function separation(a: FieldPoint, b: FieldPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function quadraticLength(start: FieldPoint, control: FieldPoint, end: FieldPoint): number {
  let length = 0;
  let last = start;
  const steps = 12;

  for (let step = 1; step <= steps; step++) {
    const t = step / steps;
    const a = (1 - t) ** 2;
    const b = 2 * t * (1 - t);
    const c = t ** 2;
    const point = {
      x: a * start.x + b * control.x + c * end.x,
      y: a * start.y + b * control.y + c * end.y,
    };
    length += separation(point, last);
    last = point;
  }

  return length;
}
