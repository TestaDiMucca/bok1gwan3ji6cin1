import type { FieldingPosition } from '#models/exhibition';
import type { BattedBall, DefensiveAssignment, DefensiveTouch, FieldingTiming, FieldPoint, GamePitchEvent, RunnerMove } from '#models/game-result';
import type { MotionStep, MotionTrack } from './field-motion.ts';
import { fieldBases, fielders, homePlate, mound, projectField } from './field-projection.ts';

const pitchTime = 420;
const catcherTime = 560;
const transferTime = 95;
const throwTime = 280;
const playTimeScale = 0.28;

interface TouchArrival {
  readonly touch: DefensiveTouch;
  readonly point: FieldPoint;
  readonly departure: number;
  readonly arrival: number;
  readonly movementEnd?: number;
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
    appendDefense(event.play?.defense ?? [], hit.step, steps, arrivals, pitchTime, event.contact.fielding);
  } else if (event.pitch.outcome !== 'foul' && event.pitch.outcome !== 'hitByPitch') {
    const reception = { at: catcherTime, point: fielders.C };
    steps.push(reception);
    if (event.runnerPlay) appendDefense(event.runnerPlay.defense, reception, steps, arrivals, catcherTime);
  }

  const tracks = fielderTracks(arrivals);
  if (event.contact) appendCoverage(event.play?.coverage ?? [], projectField(event.contact), arrivals, tracks);

  return {
    ball: { start: mound, steps },
    contactPath,
    fielders: tracks,
    runners: runnerTracks(playedRunners(event), arrivals, runnerStart(event), event.contact),
  };
}

function playedRunners(event: GamePitchEvent): readonly RunnerMove[] {
  const steal = event.runnerPlay;
  return steal ? [{ playerId: steal.runnerId, from: steal.from, to: steal.to, result: steal.outcome === 'caughtStealing' ? 'out' : 'safe' }]
    : event.play?.runners ?? [];
}

function runnerStart(event: GamePitchEvent) {
  return event.runnerPlay || event.pitch.outcome === 'inPlay' || event.pitch.outcome === 'hitByPitch' ? pitchTime : catcherTime;
}

function timedFielding(elapsed: number) {
  return pitchTime + elapsed * playTimeScale;
}

function contactFlight(contact: BattedBall, plate: FieldPoint) {
  const point = projectField(contact);
  const angle = Math.max(0, contact.launchAngle) * Math.PI / 180;
  const height = Math.tan(angle) * Math.hypot(contact.x, contact.y) / 2;
  const control = projectField({ x: contact.x / 2, y: contact.y / 2 }, height);
  const at = contact.fielding ? timedFielding(contact.fielding.ballArrivalMs) : pitchTime + (contact.kind === 'groundBall' ? 350 : 540);
  return { step: { point, control, at }, path: `M${plate.x} ${plate.y} Q${control.x} ${control.y} ${point.x} ${point.y}` };
}

function appendDefense(
  [first, ...later]: readonly DefensiveTouch[], hit: MotionStep, steps: MotionStep[], arrivals: TouchArrival[],
  start: number, timing?: FieldingTiming,
) {
  if (!first) return;
  let lastPoint = hit.point;
  const possession = timing?.possessionMs === undefined ? hit.at : timedFielding(timing.possessionMs);
  if (possession > hit.at) steps.push({ at: possession, point: hit.point });
  arrivals.push({
    touch: first, point: touchPoint(first, hit.point), arrival: possession,
    departure: timing ? timedFielding(timing.reactionMs) : Math.max(start, hit.at - 360),
    movementEnd: timing ? timedFielding(timing.arrivalMs) : undefined,
  });
  let lastTime = possession;
  let holder = first.fielder;

  for (const [index, touch] of later.entries()) {
    const point = touchPoint(touch, hit.point);
    const { departure, arrival } = throwTimes(lastTime, index === 0 ? timing : undefined);
    steps.push({ at: departure, point: lastPoint });
    const control = touch.fielder === holder ? undefined : {
      x: (lastPoint.x + point.x) / 2, y: (lastPoint.y + point.y) / 2 - 14,
    };
    steps.push({ at: arrival, point, control });

    // A covering receiver moves during the pickup/transfer. A carrier moves with the ball.
    const sameHolder = holder === touch.fielder;
    arrivals.push({ touch, point, departure: sameHolder ? departure : Math.max(start, arrival - 360), arrival });
    holder = touch.fielder;
    lastTime = arrival;
    lastPoint = point;
  }
}

function throwTimes(possession: number, timing?: FieldingTiming) {
  const release = timing?.releaseMs;
  const caught = timing?.throwArrivalMs;
  const departure = release === undefined ? possession + transferTime : timedFielding(release);
  return { departure, arrival: caught === undefined ? departure + throwTime : timedFielding(caught) };
}

function touchPoint({ at, fielder }: DefensiveAssignment, contact: FieldPoint): FieldPoint {
  if (at.kind === 'base') return fieldBases[at.base];
  if (at.kind === 'point') return projectField(at.point);
  return at.kind === 'contact' ? contact : fielders[fielder];
}

type FielderTracks = Map<FieldingPosition, { start: FieldPoint; steps: MotionStep[] }>;

function fielderTracks(arrivals: readonly TouchArrival[]): FielderTracks {
  const tracks: FielderTracks = new Map();

  for (const { touch, point, departure, arrival, movementEnd } of arrivals) {
    const track = tracks.get(touch.fielder) ?? { start: fielders[touch.fielder], steps: [] };
    const previous = track.steps.at(-1);
    if (departure > (previous?.at ?? 0)) track.steps.push({ at: departure, point: previous?.point ?? track.start });
    track.steps.push({ at: movementEnd ?? arrival, point });
    tracks.set(touch.fielder, track);
  }
  return tracks;
}

function appendCoverage(coverage: readonly DefensiveAssignment[], contact: FieldPoint, arrivals: readonly TouchArrival[], tracks: FielderTracks) {
  const firstThrow = arrivals[1]?.arrival ?? pitchTime + 540;
  for (const assignment of coverage) {
    const { fielder } = assignment;
    if (tracks.has(fielder)) continue;
    const start = fielders[fielder];
    tracks.set(fielder, { start, steps: [{ at: pitchTime, point: start }, { at: firstThrow, point: touchPoint(assignment, contact) }] });
  }
}

function runnerTracks(moves: readonly RunnerMove[], arrivals: readonly TouchArrival[], defaultStart: number, contact?: BattedBall): RunnerTrack[] {
  const tagStart = contact?.fielder && contact.kind !== 'groundBall' ? arrivals[0]?.arrival ?? defaultStart : defaultStart;
  return moves.map((move) => {
    const startTime = move.from === 3 && move.to === 4 ? tagStart : defaultStart;
    const bases = fieldBases.slice(move.from, move.to + 1);
    const retirement = arrivals.find(({ touch }) => touch.retires === move.playerId);
    const batterAtFirst = move.from === 0 && move.to === 1 ? contact?.fielding?.runnerArrivalMs : undefined;
    const duration = retirement ? retirement.arrival - startTime : batterAtFirst === undefined ? (bases.length - 1) * 335 : timedFielding(batterAtFirst) - startTime;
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
