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
  // Slower pitches show more break. Limit the illustration for unusual velocities.
  const speedScale = Math.max(
    0.75,
    Math.min(1.25, (profile.referenceMph / Math.max(1, pitch.velocity)) ** 2),
  );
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
  return { start, control, end };
}

type PitchTrace = ReturnType<typeof pitchTrace>;

export function taperedPitchPath({ start, control, end }: PitchTrace, newest: boolean): string {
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

function offset(point: FieldPoint, from: FieldPoint, to: FieldPoint, width: number): FieldPoint {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: point.x - (dy / length) * width, y: point.y + (dx / length) * width };
}

function pair({ x, y }: FieldPoint): string {
  return `${x} ${y}`;
}
