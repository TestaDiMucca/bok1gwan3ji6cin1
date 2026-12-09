import { describe, expect, it } from 'vitest';
import type { PitchKind } from '#models/game-result';
import { pitchTrace, taperedPitchPath } from './pitch-trace.ts';

const kinds: readonly PitchKind[] = ['fastball', 'slider', 'curveball', 'changeup', 'knuckleball'];

describe('strike-zone pitch traces', () => {
  it.each(kinds)('keeps %s paths monotone, mirrored, and on the recorded endpoint', (kind) => {
    for (const x of [-1.9, -0.5, 0, 0.5, 1.9]) {
      for (const y of [-1.9, -0.5, 0, 0.5, 1.9]) {
        const pitch = { kind, x, y, velocity: 90 };
        const right = pitchTrace(pitch, 'right');
        const left = pitchTrace({ ...pitch, x: -x }, 'left');

        expect(right.start.y).toBe(64);
        expect(right.end).toEqual({ x: 120 + 34 * x, y: 126 - 46 * y });
        for (const axis of ['x', 'y'] as const) {
          expect(right.control[axis]).toBeGreaterThanOrEqual(
            Math.min(right.start[axis], right.end[axis]),
          );
          expect(right.control[axis]).toBeLessThanOrEqual(
            Math.max(right.start[axis], right.end[axis]),
          );
        }
        for (const point of ['start', 'control', 'end'] as const) {
          expect(right[point].x + left[point].x).toBeCloseTo(240);
          expect(right[point].y).toBeCloseTo(left[point].y);
        }
        expect(taperedPitchPath(right, true)).not.toMatch(/NaN|Infinity/);
      }
    }
  });

  it('shows glove-side slider movement, arm-side changeup fade, and a more downward curve', () => {
    const [fastball, slider, curve, change] = kinds.map((kind) =>
      pitchTrace({ kind, x: 1.6, y: -1, velocity: 90 }, 'right'),
    );
    const middleX = (fastball.start.x + fastball.end.x) / 2;
    expect(slider.control.x).toBeLessThan(middleX);
    expect(change.control.x).toBeGreaterThan(middleX);
    expect(curve.control.y).toBeLessThan(change.control.y);
    expect(change.control.y).toBeLessThan(slider.control.y);
    expect(slider.control.y).toBeLessThan(fastball.control.y);
  });

  it('widens the ribbon toward the plate marker', () => {
    const trace = pitchTrace({ kind: 'curveball', x: 0, y: 0, velocity: 79 }, 'right');
    const coordinates =
      taperedPitchPath(trace, true)
        .match(/-?\d+(?:\.\d+)?/g)
        ?.map(Number) ?? [];
    const [sx, sy, , , ex, ey, rx, ry, , , tx, ty] = coordinates;
    expect(Math.hypot(sx - tx, sy - ty)).toBeCloseTo(0.7);
    expect(Math.hypot(ex - rx, ey - ry)).toBeCloseTo(6.2);
  });
});
