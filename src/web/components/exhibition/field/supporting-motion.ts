import type { FieldingPosition } from '#models/exhibition';
import type { FieldPoint, GameEvent } from '#models/game-result';
import type { MotionStep } from './field-motion.ts';
import { fieldBases, projectField } from './field-projection.ts';

// Limit visual shifts to keep players near their recorded positions.
const pitchShift = 7;
const backupShift = 14;

export function supportingMotion(
  event: GameEvent,
  position: FieldingPosition,
  start: FieldPoint,
  pitchTime: number,
  endTime: number,
): MotionStep[] {
  if (!event.contact || !event.pitch || position === 'C' || position === 'P') return [];
  const pitchTarget = fieldBases[4];
  const shade = toward(
    start,
    { x: pitchTarget.x + event.pitch.x * 12, y: pitchTarget.y },
    pitchShift,
  );
  const contact = projectField(event.contact);
  const backup = toward(shade, contact, backupShift);
  const end = Math.max(endTime, pitchTime + 140);
  return [
    { at: pitchTime * 0.7, point: shade },
    { at: pitchTime + (end - pitchTime) * 0.5, point: backup },
    { at: end, point: start },
  ];
}

function toward(start: FieldPoint, target: FieldPoint, limit: number): FieldPoint {
  const dx = target.x - start.x;
  const dy = target.y - start.y;
  const distance = Math.hypot(dx, dy);
  const scale = distance ? Math.min(1, limit / distance) : 0;
  return { x: start.x + dx * scale, y: start.y + dy * scale };
}
