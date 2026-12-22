import { describe, expect, it } from 'vitest';
import type { PitchKind } from '#models/game-result';
import { pitchTypes } from '#models/pitch-types';
import { pitchTrace, taperedPitchPath } from './pitch-trace.ts';

const kinds = Object.keys(pitchTypes) as PitchKind[];

it('illustrates recorded knuckleball flutter without moving the endpoints', () => {
  const pitch = { kind: 'knuckleball', x: 0, y: 0, velocity: 75 } as const;
  const old = pitchTrace(pitch, 'right');
  const good = pitchTrace({ ...pitch, knuckleballQuality: 1 }, 'right');
  const poor = pitchTrace({ ...pitch, knuckleballQuality: 0 }, 'right');
  expect(good.start).toEqual(old.start);
  expect(good.end).toEqual(old.end);
  expect(taperedPitchPath(good, true)).not.toBe(taperedPitchPath(poor, true));
  expect(taperedPitchPath(good, true)).toContain(' C');
  expect(taperedPitchPath(old, true)).toContain(' Q');
});

describe('strike-zone pitch traces', () => {
  it.each(kinds)('keeps %s paths in the chart, mirrored, and on the recorded endpoint', (kind) => {
    for (const x of [-1.9, -0.5, 0, 0.5, 1.9]) {
      for (const y of [-1.9, -0.5, 0, 0.5, 1.9]) {
        const pitch = { kind, x, y, velocity: 90 };
        const right = pitchTrace(pitch, 'right');
        const left = pitchTrace({ ...pitch, x: -x }, 'left');

        expect(right.start.y).toBe(64);
        expect(right.end).toEqual({ x: 120 + 34 * x, y: 126 - 46 * y });
        expect(right.control.x).toBeGreaterThanOrEqual(8);
        expect(right.control.x).toBeLessThanOrEqual(232);
        expect(right.control.y).toBeGreaterThanOrEqual(6);
        expect(right.control.y).toBeLessThanOrEqual(214);
        for (const point of ['start', 'control', 'end'] as const) {
          expect(right[point].x + left[point].x).toBeCloseTo(240);
          expect(right[point].y).toBeCloseTo(left[point].y);
        }
        expect(taperedPitchPath(right, true)).not.toMatch(/NaN|Infinity/);
      }
    }
  });

  it('shows glove-side slider movement, arm-side changeup fade, and a more downward curve', () => {
    const [fastball, slider, curve, change] = (
      ['fastball', 'slider', 'curveball', 'changeup'] as const
    ).map((kind) => pitchTrace({ kind, x: 1.6, y: -1, velocity: 90 }, 'right'));
    const middleX = (fastball.start.x + fastball.end.x) / 2;
    expect(slider.control.x).toBeLessThan(middleX);
    expect(change.control.x).toBeGreaterThan(middleX);
    expect(curve.control.y).toBeLessThan(change.control.y);
    expect(change.control.y).toBeLessThan(slider.control.y);
    expect(slider.control.y).toBeLessThan(fastball.control.y);
  });

  it('gives the curve a distinct late drop while keeping the plate location fixed', () => {
    const trace = (kind: PitchKind) => pitchTrace({ kind, x: 0, y: 0, velocity: 85 }, 'right');
    const curve = trace('curveball');
    const slider = trace('slider');
    const fastball = trace('fastball');
    expect(curve.control.y).toBeLessThan(curve.start.y);
    expect(curve.control.y).toBeLessThan(slider.control.y);
    expect(slider.control.y).toBeLessThan(fastball.control.y);
    expect(curve.end).toEqual(fastball.end);
  });

  it('gives the curveball a visibly stronger vertical arc than the changeup', () => {
    const trace = (kind: PitchKind) => pitchTrace({ kind, x: 0.5, y: -0.5, velocity: 85 }, 'right');
    const curve = trace('curveball');
    const change = trace('changeup');
    const bend = ({ start, control, end }: typeof curve) => (start.y + end.y) / 2 - control.y;
    expect(bend(curve)).toBeGreaterThan(bend(change) + 20);
    expect(curve.end).toEqual(change.end);
  });

  it('shows more break for a slower pitch and keeps the recorded endpoint', () => {
    const fast = pitchTrace({ kind: 'curveball', x: 0, y: 0, velocity: 90 }, 'right');
    const slow = pitchTrace({ kind: 'curveball', x: 0, y: 0, velocity: 70 }, 'right');
    expect(slow.control.y).toBeLessThan(fast.control.y);
    expect(slow.end).toEqual(fast.end);
  });

  it('shows arm-side sink, a short cut, a wide sweep, and a high lob', () => {
    const trace = (kind: PitchKind, hand: 'left' | 'right' = 'right') =>
      pitchTrace({ kind, x: 0, y: 0, velocity: kind === 'eephus' ? 60 : 90 }, hand);
    const sinker = trace('sinker');
    const cutter = trace('cutter');
    const sweeper = trace('sweeper');
    const lob = trace('eephus');
    expect(sinker.control.x).toBeGreaterThan((sinker.start.x + sinker.end.x) / 2);
    expect(cutter.control.x).toBeLessThan((cutter.start.x + cutter.end.x) / 2);
    expect(sweeper.control.x).toBeLessThan(cutter.control.x);
    expect(lob.control.y).toBeLessThan(lob.start.y);
    for (const kind of ['sinker', 'cutter', 'sweeper', 'eephus'] as const) {
      const right = trace(kind);
      const left = trace(kind, 'left');
      expect(right.control.x + left.control.x).toBeCloseTo(240);
      expect(right.control.y).toBeCloseTo(left.control.y);
      expect(right.end).toEqual({ x: 120, y: 126 });
      expect(taperedPitchPath(right, true)).not.toMatch(/NaN|Infinity/);
    }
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
