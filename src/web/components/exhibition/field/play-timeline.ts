import type { FieldingPosition } from '#models/exhibition';
import type {
  BattedBall,
  DefensiveAssignment,
  DefensiveTouch,
  FieldingTiming,
  FieldPoint,
  GamePitchEvent,
  RunnerMove,
} from '#models/game-result';
import type { ContactTrail, MotionStep, MotionTrack } from './field-motion.ts';
import { fieldBases, fielders, homePlate, mound, projectField } from './field-projection.ts';
import {
  backupStep,
  coverageDestination,
  fielderTravelSeconds,
  shallowPickup,
} from './field-recovery.ts';

const pitchTime = 420;
const catcherTime = 560;
const transferTime = 95;
const throwTime = 280;
const playTimeScale = 0.28;
const contactSpeed = 0.6;

interface TouchArrival {
  readonly touch: DefensiveTouch;
  readonly point: FieldPoint;
  readonly departure: number;
  readonly arrival: number;
  readonly movementEnd?: number;
}

export interface RunnerTrack {
  readonly move: RunnerMove;
  readonly track: MotionTrack & { readonly steps: MotionStep[] };
}

export function playTimeline(event: GamePitchEvent) {
  const plate = { x: homePlate.x + event.pitch.x * 3, y: homePlate.y - event.pitch.y * 1.5 };
  const pitchControl = { x: (mound.x + plate.x) / 2, y: (mound.y + plate.y) / 2 - 3 };
  const steps: MotionStep[] = [{ at: pitchTime, point: plate, control: pitchControl }];
  const arrivals: TouchArrival[] = [];
  let contactTrail: ContactTrail | undefined;

  if (event.contact) {
    const defense = event.play?.defense ?? [];
    const flight = contactFlight(event.contact, plate, defense[0]);
    contactTrail = {
      path: flight.path,
      start: pitchTime,
      duration: (flight.pickup.at - pitchTime) / contactSpeed,
    };
    steps.push(...flight.steps);
    appendDefense(
      defense,
      flight.pickup,
      steps,
      arrivals,
      pitchTime,
      event.contact.fielding,
      flight.steps.length > 1,
    );
  } else if (event.pitch.outcome !== 'foul' && event.pitch.outcome !== 'hitByPitch') {
    const reception = { at: catcherTime, point: fielders.C };
    steps.push(reception);
    if (event.runnerPlay)
      appendDefense(event.runnerPlay.defense, reception, steps, arrivals, catcherTime);
  }

  const tracks = fielderTracks(arrivals);
  const coverage = event.contact
    ? appendCoverage(event.play?.coverage ?? [], arrivals, tracks)
    : undefined;
  const runners = runnerTracks(playedRunners(event), arrivals, runnerStart(event), event.contact);
  if (event.contact) {
    rescaleAfterContact(steps);
    for (const track of tracks.values()) rescaleAfterContact(track.steps);
    for (const { track } of runners) rescaleAfterContact(track.steps);
  }

  return {
    ball: { start: mound, steps },
    contactTrail,
    fielders: tracks,
    backups: coverage?.backups,
    shades: coverage?.shades,
    runners,
  };
}

function playedRunners(event: GamePitchEvent): readonly RunnerMove[] {
  const steal = event.runnerPlay;
  return steal
    ? [
        {
          playerId: steal.runnerId,
          from: steal.from,
          to: steal.to,
          result: steal.outcome === 'caughtStealing' ? 'out' : 'safe',
        },
      ]
    : (event.play?.runners ?? []);
}

function runnerStart(event: GamePitchEvent) {
  return event.runnerPlay ||
    event.pitch.outcome === 'inPlay' ||
    event.pitch.outcome === 'hitByPitch'
    ? pitchTime
    : catcherTime;
}

function timedFielding(elapsed: number) {
  return pitchTime + elapsed * playTimeScale;
}

function contactFlight(contact: BattedBall, plate: FieldPoint, first?: DefensiveTouch) {
  const point = projectField(contact);
  const angle = (Math.max(0, contact.launchAngle) * Math.PI) / 180;
  const height = (Math.tan(angle) * Math.hypot(contact.x, contact.y)) / 2;
  const control = projectField({ x: contact.x / 2, y: contact.y / 2 }, height);
  const at = contact.fielding
    ? timedFielding(contact.fielding.ballArrivalMs)
    : pitchTime + (contact.kind === 'groundBall' ? 350 : 540);
  const landing = { point, control, at };
  const path = `M${plate.x} ${plate.y} Q${control.x} ${control.y} ${point.x} ${point.y}`;
  const possession = contact.fielding?.possessionMs;
  const recovery = shallowPickup(
    contact,
    first,
    (at - pitchTime) / (1000 * playTimeScale),
    possession === undefined ? undefined : possession / 1000,
  );
  if (!recovery) return { steps: [landing], pickup: landing, path };

  const pickupPoint = projectField(recovery.point);
  const pickup = { point: pickupPoint, at: timedFielding(recovery.time * 1000) };
  return { steps: [landing, pickup], pickup, path: `${path} L${pickupPoint.x} ${pickupPoint.y}` };
}

function rescaleAfterContact(steps: MotionStep[]) {
  for (const [index, step] of steps.entries()) {
    if (step.at > pitchTime)
      steps[index] = { ...step, at: pitchTime + (step.at - pitchTime) / contactSpeed };
  }
}

function appendDefense(
  [first, ...later]: readonly DefensiveTouch[],
  hit: MotionStep,
  steps: MotionStep[],
  arrivals: TouchArrival[],
  start: number,
  timing?: FieldingTiming,
  rolled = false,
) {
  if (!first) return;
  let lastPoint = hit.point;
  const possession = Math.max(
    hit.at,
    timing?.possessionMs === undefined ? hit.at : timedFielding(timing.possessionMs),
  );
  if (possession > hit.at) steps.push({ at: possession, point: hit.point });
  arrivals.push({
    touch: first,
    point: touchPoint(first, hit.point),
    arrival: possession,
    departure: firstDeparture(start, hit.at, timing, rolled),
    movementEnd: timing && !rolled ? timedFielding(timing.arrivalMs) : undefined,
  });
  let lastTime = possession;
  let holder = first.fielder;

  for (const [index, touch] of later.entries()) {
    const point = touchPoint(touch, hit.point);
    const { departure, arrival } = throwTimes(lastTime, index === 0 ? timing : undefined);
    steps.push({ at: departure, point: lastPoint });
    const control =
      touch.fielder === holder
        ? undefined
        : {
            x: (lastPoint.x + point.x) / 2,
            y: (lastPoint.y + point.y) / 2 - 14,
          };
    steps.push({ at: arrival, point, control });

    // A covering receiver moves during the pickup/transfer. A carrier moves with the ball.
    const sameHolder = holder === touch.fielder;
    arrivals.push({
      touch,
      point,
      departure: sameHolder ? departure : Math.max(start, arrival - 360),
      arrival,
    });
    holder = touch.fielder;
    lastTime = arrival;
    lastPoint = point;
  }
}

function firstDeparture(
  start: number,
  arrival: number,
  timing: FieldingTiming | undefined,
  rolled: boolean,
) {
  if (timing) return timedFielding(timing.reactionMs);
  return rolled ? start + 70 : Math.max(start, arrival - 360);
}

function throwTimes(possession: number, timing?: FieldingTiming) {
  const release = timing?.releaseMs;
  const caught = timing?.throwArrivalMs;
  const departure = release === undefined ? possession + transferTime : timedFielding(release);
  return {
    departure,
    arrival: caught === undefined ? departure + throwTime : timedFielding(caught),
  };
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
    if (departure > (previous?.at ?? 0))
      track.steps.push({ at: departure, point: previous?.point ?? track.start });
    track.steps.push({ at: movementEnd ?? arrival, point });
    tracks.set(touch.fielder, track);
  }
  return tracks;
}

function appendCoverage(
  coverage: readonly DefensiveAssignment[],
  arrivals: readonly TouchArrival[],
  tracks: FielderTracks,
) {
  const backups = new Set<FieldingPosition>();
  const shades = new Set<FieldingPosition>();
  for (const assignment of coverage) {
    const { fielder } = assignment;
    if (tracks.has(fielder)) continue;
    const destination = coverageDestination(assignment);
    if (!destination) continue;
    const deadline = arrivalAtBase(arrivals, destination.base);
    const reach = timedFielding(fielderTravelSeconds(fielder, destination.point) * 1000);
    const start = fielders[fielder];
    if (reach <= deadline) {
      tracks.set(fielder, {
        start,
        steps: [
          { at: pitchTime + 64, point: start },
          { at: reach, point: projectField(destination.point) },
        ],
      });
      if (assignment.at.kind === 'point') backups.add(fielder);
    } else if (assignment.at.kind === 'point') {
      const step = backupStep(
        fielder,
        destination.point,
        (deadline - pitchTime) / (1000 * playTimeScale),
      );
      if (!step) continue;
      tracks.set(fielder, {
        start,
        steps: [
          { at: pitchTime + 64, point: start },
          { at: deadline, point: projectField(step) },
        ],
      });
      shades.add(fielder);
    }
  }
  return { backups, shades };
}

function arrivalAtBase(arrivals: readonly TouchArrival[], base: number) {
  const receipt = arrivals.find(({ touch }) => touch.at.kind === 'base' && touch.at.base === base);
  return receipt?.arrival ?? arrivals.at(-1)?.arrival ?? pitchTime + 540;
}

function runnerTracks(
  moves: readonly RunnerMove[],
  arrivals: readonly TouchArrival[],
  defaultStart: number,
  contact?: BattedBall,
): RunnerTrack[] {
  const tagStart =
    contact?.fielder && contact.kind !== 'groundBall'
      ? (arrivals[0]?.arrival ?? defaultStart)
      : defaultStart;
  return moves.map((move) => {
    const startTime = move.from === 3 && move.to === 4 ? tagStart : defaultStart;
    const bases = fieldBases.slice(move.from, move.to + 1);
    const retirement = arrivals.find(({ touch }) => touch.retires === move.playerId);
    const batterAtFirst =
      move.from === 0 && move.to === 1 ? contact?.fielding?.runnerArrivalMs : undefined;
    const duration = retirement
      ? retirement.arrival - startTime
      : batterAtFirst === undefined
        ? (bases.length - 1) * 335
        : timedFielding(batterAtFirst) - startTime;
    const steps = [{ at: startTime, point: bases[0] }];

    for (const [index, base] of bases.slice(1).entries()) {
      const previous = bases[index];
      const stopShort = retirement && index === bases.length - 2;
      const point = stopShort
        ? {
            x: previous.x + (base.x - previous.x) * 0.88,
            y: previous.y + (base.y - previous.y) * 0.88,
          }
        : base;
      steps.push({ at: startTime + (duration * (index + 1)) / (bases.length - 1), point });
    }
    return { move, track: { start: bases[0], steps } };
  });
}
