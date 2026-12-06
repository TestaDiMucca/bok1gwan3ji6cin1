import type { FieldingPosition } from '#models/exhibition';
import type { BattedBall, DefensiveTouch, FieldPoint, GamePitchEvent, RunnerMove } from '#models/game-result';
import type { MotionStep, MotionTrack } from './field-motion.ts';
import { fieldBases, fielders, homePlate, mound, projectField } from './field-projection.ts';

const pitchTime = 420;
const catcherTime = 560;
const transferTime = 95;
const throwTime = 280;

interface TouchArrival {
  readonly touch: DefensiveTouch;
  readonly point: FieldPoint;
  readonly departure: number;
  readonly arrival: number;
}

export interface RunnerTrack {
  readonly move: RunnerMove;
  readonly track: MotionTrack;
}

export function playTimeline(event: GamePitchEvent) {
  const plate = { x: homePlate.x + event.pitch.x * 3, y: homePlate.y - event.pitch.y * 1.5 };
  const pitchControl = { x: (mound.x + plate.x) / 2, y: (mound.y + plate.y) / 2 - 3 };
  const steps: MotionStep[] = [{ at: pitchTime, point: plate, control: pitchControl }];
  const arrivals: TouchArrival[] = [];
  let contactPath: string | undefined;

  if (event.contact) {
    const hit = contactFlight(event.contact, plate);
    contactPath = hit.path;
    steps.push(hit.step);
    appendDefense(event.play?.defense ?? [], hit.step, steps, arrivals);
  } else if (event.pitch.outcome !== 'foul') {
    steps.push({ at: catcherTime, point: fielders.C });
  }

  return {
    ball: { start: mound, steps },
    contactPath,
    fielders: fielderTracks(arrivals),
    runners: runnerTracks(event.play?.runners ?? [], arrivals, event.pitch.outcome === 'inPlay' ? pitchTime : catcherTime),
  };
}

function contactFlight(contact: BattedBall, plate: FieldPoint) {
  const point = projectField(contact);
  const angle = Math.max(0, contact.launchAngle) * Math.PI / 180;
  const height = Math.tan(angle) * Math.hypot(contact.x, contact.y) / 2;
  const control = projectField({ x: contact.x / 2, y: contact.y / 2 }, height);
  const at = pitchTime + (contact.kind === 'groundBall' ? 350 : 540);
  return { step: { point, control, at }, path: `M${plate.x} ${plate.y} Q${control.x} ${control.y} ${point.x} ${point.y}` };
}

function appendDefense(touches: readonly DefensiveTouch[], hit: MotionStep, steps: MotionStep[], arrivals: TouchArrival[]) {
  let lastPoint = hit.point;
  let lastTime = hit.at;
  let holder: FieldingPosition | undefined;

  for (const touch of touches) {
    const point = touchPoint(touch, hit.point);
    const departure = holder ? lastTime + transferTime : pitchTime;
    const arrival = holder ? departure + throwTime : hit.at;

    if (holder) {
      steps.push({ at: departure, point: lastPoint });
      const control = touch.fielder === holder ? undefined : {
        x: (lastPoint.x + point.x) / 2, y: (lastPoint.y + point.y) / 2 - 14,
      };
      steps.push({ at: arrival, point, control });
    }

    // A covering receiver moves during the pickup/transfer. A carrier moves with the ball.
    const sameHolder = holder === touch.fielder;
    arrivals.push({ touch, point, departure: sameHolder ? departure : Math.max(pitchTime, arrival - 360), arrival });
    holder = touch.fielder;
    lastTime = arrival;
    lastPoint = point;
  }
}

function touchPoint({ at, fielder }: DefensiveTouch, contact: FieldPoint): FieldPoint {
  if (at.kind === 'base') return fieldBases[at.base];
  return at.kind === 'contact' ? contact : fielders[fielder];
}

function fielderTracks(arrivals: readonly TouchArrival[]): ReadonlyMap<FieldingPosition, MotionTrack> {
  const tracks = new Map<FieldingPosition, { start: FieldPoint; steps: MotionStep[] }>();

  for (const { touch, point, departure, arrival } of arrivals) {
    const track = tracks.get(touch.fielder) ?? { start: fielders[touch.fielder], steps: [] };
    const previous = track.steps.at(-1);
    if (departure > (previous?.at ?? 0)) track.steps.push({ at: departure, point: previous?.point ?? track.start });
    track.steps.push({ at: arrival, point });
    tracks.set(touch.fielder, track);
  }
  return tracks;
}

function runnerTracks(moves: readonly RunnerMove[], arrivals: readonly TouchArrival[], startTime: number): RunnerTrack[] {
  return moves.map((move) => {
    const bases = fieldBases.slice(move.from, move.to + 1);
    const retirement = arrivals.find(({ touch }) => touch.retires === move.playerId);
    const duration = retirement ? retirement.arrival - startTime : (bases.length - 1) * 335;
    const steps = [{ at: startTime, point: bases[0] }];

    for (const [index, base] of bases.slice(1).entries()) {
      const previous = bases[index];
      const stopShort = retirement && index === bases.length - 2;
      const point = stopShort ? { x: previous.x + (base.x - previous.x) * 0.88, y: previous.y + (base.y - previous.y) * 0.88 } : base;
      steps.push({ at: startTime + duration * (index + 1) / (bases.length - 1), point });
    }
    return { move, track: { start: bases[0], steps } };
  });
}
