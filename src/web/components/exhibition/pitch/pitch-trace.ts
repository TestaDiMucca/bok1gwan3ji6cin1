import { illustratedSpeedScale } from '#helpers/pitch-illustration';
import type { ThrowingHand } from '#models/exhibition';
import type { FieldPoint, Pitch } from '#models/game-result';
import { pitchTypes } from '#models/pitch-types';

function between(value: number, start: number, end: number): number {
  return Math.min(Math.max(value, Math.min(start, end)), Math.max(start, end));
}

export function pitchTrace(pitch: Pitch, throws: ThrowingHand) {
  const armSide = throws === 'right' ? -1 : 1;
  const start = { x: 120 + armSide * 16, y: 64 };
  const end = { x: 120 + pitch.x * 34, y: 126 - pitch.y * 46 };
  const profile = pitchTypes[pitch.kind];
  const speedScale = illustratedSpeedScale(pitch.kind, pitch.velocity);
  // A quadratic curve reaches half its control-point offset at the midpoint.
  // Double the illustrated break so it remains visible in the small zone chart.
  const lateral = (start.x + end.x) / 2 - armSide * profile.movement.armSide * 34 * 2 * speedScale;
  // Exaggerate the curveball's vertical bend in the chart only.
  const illustratedDrop = profile.movement.drop * (pitch.kind === 'curveball' ? 1.7 : 1);
  // Breaking pitches may bow across the zone. Lobs rise above the release point.
  const control = {
    x:
      profile.movement.bow || profile.family === 'breaking'
        ? between(lateral, 8, 232)
        : between(lateral, start.x, end.x),
    y: profile.movement.arc
      ? Math.max(6, Math.min(start.y, end.y) - profile.movement.arc * speedScale)
      : between((start.y + end.y) / 2 - illustratedDrop * 46 * 2 * speedScale, 6, 214),
  };
  const flutter =
    pitch.kind === 'knuckleball' && pitch.knuckleballQuality !== undefined
      ? { amplitude: armSide * (0.6 + 4 * pitch.knuckleballQuality), phase: pitch.velocity % 5 }
      : undefined;
  return { start, control, end, flutter };
}

type PitchTrace = ReturnType<typeof pitchTrace>;

export function taperedPitchPath(
  { start, control, end, flutter }: PitchTrace,
  newest: boolean,
): string {
  if (flutter) {
    const left: FieldPoint[] = [];
    const right: FieldPoint[] = [];
    // Fade the illustrated flutter at both ends to preserve the release and plate location.
    const samples = 24;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const point = {
        x:
          (1 - t) ** 2 * start.x +
          2 * (1 - t) * t * control.x +
          t ** 2 * end.x +
          flutter.amplitude * Math.sin(Math.PI * t) * Math.sin(4 * Math.PI * t + flutter.phase),
        y: (1 - t) ** 2 * start.y + 2 * (1 - t) * t * control.y + t ** 2 * end.y,
      };
      const width = 0.35 + t * ((newest ? 3.1 : 2.2) - 0.35);
      left.push(offset(point, start, end, width));
      right.push(offset(point, start, end, -width));
    }
    return `M${pair(left[0])}${smoothSegments(left)} L${pair(right[samples])}${smoothSegments(right.reverse())} Z`;
  }
  const lead = Math.hypot(control.x - start.x, control.y - start.y) > 0 ? control : end;
  const approach = Math.hypot(end.x - control.x, end.y - control.y) > 0 ? control : start;
  const outer = newest ? 3.1 : 2.2;

  function edge(side: number) {
    return {
      start: offset(start, start, lead, side * 0.35),
      control: offset(control, start, end, (side * (outer + 0.35)) / 2),
      end: offset(end, approach, end, side * outer),
    };
  }

  const left = edge(1);
  const right = edge(-1);
  return `M${pair(left.start)} Q${pair(left.control)} ${pair(left.end)} L${pair(right.end)} Q${pair(right.control)} ${pair(right.start)} Z`;
}

function smoothSegments(points: FieldPoint[]): string {
  return points
    .slice(0, -1)
    .map((point, i) => {
      const before = points[Math.max(0, i - 1)];
      const next = points[i + 1];
      const after = points[Math.min(points.length - 1, i + 2)];
      const first = { x: point.x + (next.x - before.x) / 6, y: point.y + (next.y - before.y) / 6 };
      const second = { x: next.x - (after.x - point.x) / 6, y: next.y - (after.y - point.y) / 6 };
      return ` C${pair(first)} ${pair(second)} ${pair(next)}`;
    })
    .join('');
}

function offset(point: FieldPoint, from: FieldPoint, to: FieldPoint, width: number): FieldPoint {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: point.x - (dy / length) * width, y: point.y + (dx / length) * width };
}

function pair({ x, y }: FieldPoint): string {
  return `${x} ${y}`;
}
