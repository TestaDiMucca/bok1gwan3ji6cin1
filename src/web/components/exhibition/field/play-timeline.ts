import type { FieldingPosition } from '#models/exhibition';
import type {
  BattedBall,
  DefensiveAssignment,
  DefensiveTouch,
  FieldingTiming,
  FieldPoint,
  GameEvent,
  GamePitchEvent,
  LiveBallRuling,
  RunnerMove,
} from '#models/game-result';
import type { FrozenParkContext } from '#models/park';
import type { ContactTrail, MotionStep, MotionTrack } from './field-motion.ts';
import { supportingMotion } from './supporting-motion.ts';
import {
  fieldBases,
  fielders,
  homePlate,
  mound,
  projectField,
  projectedFielders,
} from './field-projection.ts';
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

export function playTimeline(
  event: GamePitchEvent,
  context?: FrozenParkContext,
): ReturnType<typeof timeline>;
export function playTimeline(
  event: GameEvent,
  context?: FrozenParkContext,
): ReturnType<typeof timeline>;
export function playTimeline(event: GameEvent, context?: FrozenParkContext) {
  return timeline(event, context);
}
function timeline(event: GameEvent, context?: FrozenParkContext) {
  const starts = projectedFielders(
    context,
    'defensivePlan' in event ? event.defensivePlan : undefined,
  );
  const plate = {
    x: homePlate.x + (event.pitch?.x ?? 0) * 3,
    y: homePlate.y - (event.pitch?.y ?? 0) * 1.5,
  };
  const pitchControl = { x: (mound.x + plate.x) / 2, y: (mound.y + plate.y) / 2 - 3 };
  const steps: MotionStep[] = event.pitch
    ? [{ at: pitchTime, point: plate, control: pitchControl }]
    : [];
  const arrivals: TouchArrival[] = [];
  const contactTrail = event.contact
    ? appendContact(event, event.contact, plate, steps, arrivals, starts, context)
    : appendPitchOrIncident(event, steps, arrivals, starts);

  const tracks = fielderTracks(arrivals, starts);
  const coverage = event.contact
    ? appendCoverage(event.play?.coverage ?? [], arrivals, tracks, starts, context)
    : undefined;
  const runners = eventRunnerTracks(event, arrivals);
  if (event.contact) {
    rescaleAfterContact(steps);
    for (const track of tracks.values()) rescaleAfterContact(track.steps);
    for (const { track } of runners) rescaleAfterContact(track.steps);
  }

  // Supporting shifts end at the original position and never replace recorded touches.
  const endTime = Math.max(
    catcherTime,
    ...steps.map(({ at }) => at),
    ...[...tracks.values(), ...runners.map(({ track }) => track)].flatMap(({ steps }) =>
      steps.map(({ at }) => at),
    ),
  );
  const supporting = new Map<FieldingPosition, MotionTrack>();
  for (const position of Object.keys(starts) as FieldingPosition[]) {
    if (tracks.has(position)) continue;
    const motion = supportingMotion(event, position, starts[position], pitchTime, endTime);
    if (motion.length) supporting.set(position, { start: starts[position], steps: motion });
  }

  return {
    ball: { start: mound, steps },
    contactTrail,
    fielders: tracks,
    supporting,
    backups: coverage?.backups,
    shades: coverage?.shades,
    runners,
  };
}

function appendContact(
  event: GameEvent,
  contact: BattedBall,
  plate: FieldPoint,
  steps: MotionStep[],
  arrivals: TouchArrival[],
  starts: typeof fielders,
  context?: FrozenParkContext,
): ContactTrail {
  const defense = event.play?.defense ?? [];
  if (contact.motion?.length)
    return recordedContact(
      contact,
      plate,
      steps,
      arrivals,
      starts,
      defense,
      event.play?.liveBallRulings,
    );
  const flight = contactFlight(contact, plate, defense[0], context);
  steps.push(...flight.steps);
  appendDefense(defense, flight.pickup, steps, arrivals, pitchTime, {
    timing: contact.fielding,
    rolled: flight.steps.length > 1,
    forceRace: contact.forceRace,
    starts,
  });
  const afterContact = trailAfterContact(flight.steps[0], steps);
  return {
    path: flight.path,
    start: pitchTime,
    duration: (flight.steps[0].at - pitchTime) / contactSpeed,
    ...(afterContact && { afterContact }),
    bounce:
      contact.kind === 'groundBall'
        ? {
            point: flight.steps[0].point,
            at: pitchTime + (flight.steps[0].at - pitchTime) / contactSpeed,
          }
        : undefined,
  };
}

function recordedContact(
  contact: BattedBall,
  plate: FieldPoint,
  steps: MotionStep[],
  arrivals: TouchArrival[],
  starts: typeof fielders,
  defense: readonly DefensiveTouch[],
  rulings?: readonly LiveBallRuling[],
): ContactTrail {
  const [first, ...later] = contact.motion!;
  const shallowRoll =
    first.kind === 'flight' &&
    (later[0]?.kind === 'roll' ||
      (contact.wall && !contact.wall.cleared && later[0]?.kind === 'flight'))
      ? later[0]
      : undefined;
  const touchSegments = shallowRoll ? later.slice(1) : later;
  const point = projectField(first.to);
  const control = first.kind === 'flight' ? flightControl(contact) : undefined;
  const landing = { point, control, at: timedFielding(first.endMs) };
  steps.push(landing);
  if (shallowRoll)
    steps.push({ point: projectField(shallowRoll.to), at: timedFielding(shallowRoll.endMs) });
  appendRecordedSegments(touchSegments, defense, rulings, steps);
  const firstTouch = defense[0];
  if (firstTouch)
    arrivals.push({
      touch: firstTouch,
      point: shallowRoll ? projectField(shallowRoll.to) : touchPoint(firstTouch, point, starts),
      departure: firstDeparture(pitchTime, landing.at, contact.fielding, first.kind === 'roll'),
      arrival: timedFielding(contact.fielding?.possessionMs ?? first.endMs),
      movementEnd: shallowRoll
        ? timedFielding(shallowRoll.endMs)
        : contact.fielding
          ? timedFielding(contact.fielding.arrivalMs)
          : undefined,
    });
  recordTouchArrivals(defense, touchSegments, rulings, arrivals);
  const afterContact = trailAfterContact(landing, steps);
  const path = control
    ? `M${plate.x} ${plate.y} Q${control.x} ${control.y} ${point.x} ${point.y}`
    : `M${plate.x} ${plate.y} L${point.x} ${point.y}`;
  return {
    path,
    start: pitchTime,
    duration: (landing.at - pitchTime) / contactSpeed,
    ...(afterContact && { afterContact }),
    ...(shallowRoll && {
      bounce: { point, at: pitchTime + (landing.at - pitchTime) / contactSpeed },
    }),
  };
}

function recordTouchArrivals(
  defense: readonly DefensiveTouch[],
  touchSegments: NonNullable<BattedBall['motion']>,
  rulings: readonly LiveBallRuling[] | undefined,
  arrivals: TouchArrival[],
) {
  for (const [index, touch] of defense.slice(1).entries()) {
    const segment = touchSegments[index];
    if (!segment) break;
    const ruling =
      touch.retires &&
      rulings?.find(
        ({ playerId, kind }) => playerId === touch.retires && (kind === 'tag' || kind === 'appeal'),
      );
    const arrival = timedFielding(ruling ? Math.max(segment.endMs, ruling.atMs) : segment.endMs);
    arrivals.push({
      touch,
      point: projectField(segment.to),
      departure:
        segment.kind === 'carry'
          ? timedFielding(segment.startMs)
          : Math.max(pitchTime, arrival - 360),
      arrival,
      movementEnd: timedFielding(segment.endMs),
    });
  }
}

function appendRecordedSegments(
  touchSegments: NonNullable<BattedBall['motion']>,
  defense: readonly DefensiveTouch[],
  rulings: readonly LiveBallRuling[] | undefined,
  steps: MotionStep[],
) {
  for (const [index, segment] of touchSegments.entries()) {
    if (segment.startMs > (steps.at(-1)!.at - pitchTime) / playTimeScale)
      steps.push({ point: projectField(segment.from), at: timedFielding(segment.startMs) });
    const from = projectField(segment.from);
    const to = projectField(segment.to);
    steps.push({
      point: to,
      at: timedFielding(segment.endMs),
      ...(segment.kind === 'throw' && {
        control: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 - 14 },
      }),
    });
    const retired = defense[index + 1]?.retires;
    const ruling =
      retired &&
      rulings?.find(
        ({ playerId, kind }) => playerId === retired && (kind === 'tag' || kind === 'appeal'),
      );
    if (ruling && ruling.atMs > segment.endMs)
      steps.push({ point: to, at: timedFielding(ruling.atMs) });
  }
}

function trailAfterContact(first: MotionStep, steps: readonly MotionStep[]) {
  let point = first.point;
  let path = `M${point.x} ${point.y}`;
  let end = first.at;
  for (const step of steps.slice(steps.indexOf(first) + 1)) {
    if (step.point.x === point.x && step.point.y === point.y) continue;
    path += step.control
      ? ` Q${step.control.x} ${step.control.y} ${step.point.x} ${step.point.y}`
      : ` L${step.point.x} ${step.point.y}`;
    point = step.point;
    end = step.at;
  }
  if (end <= first.at) return undefined;
  return {
    path,
    start: pitchTime + (first.at - pitchTime) / contactSpeed,
    duration: (end - first.at) / contactSpeed,
  };
}

function appendPitchOrIncident(
  event: GameEvent,
  steps: MotionStep[],
  arrivals: TouchArrival[],
  starts: typeof fielders,
): undefined {
  if (!event.pitch) {
    appendDefense(event.incident?.defense ?? [], { at: 0, point: mound }, steps, arrivals, 0, {
      starts,
    });
    return undefined;
  }
  if (['foul', 'foulBunt', 'hitByPitch'].includes(event.pitch.outcome)) return undefined;
  const reception = { at: catcherTime, point: fielders.C };
  steps.push(reception);
  if (appendHomeSteal(event, arrivals, starts)) return undefined;
  if (event.incident?.uncaughtThirdTiming) {
    const timing = event.incident.uncaughtThirdTiming;
    const [catcher, receiver] = event.incident.defense;
    if (!catcher) return undefined;
    const recovery = catcherTime + timing.recoveryMs * playTimeScale;
    arrivals.push({ touch: catcher, point: starts.C, departure: 0, arrival: recovery });
    steps.push({ at: recovery, point: reception.point });
    if (!receiver || !timing.race) return undefined;
    const departure = recovery + timing.race.exchangeMs * playTimeScale;
    const arrival = departure + timing.race.flightMs * playTimeScale;
    const tag = arrival + timing.race.tagMs * playTimeScale;
    const point = touchPoint(receiver, reception.point, starts);
    arrivals.push({
      touch: receiver,
      point,
      departure: catcherTime,
      movementEnd: arrival,
      arrival: tag,
    });
    steps.push(
      { at: departure, point: reception.point },
      { at: arrival, point },
      { at: tag, point },
    );
    return undefined;
  }
  if (event.runnerPlay?.timing) {
    const { timing, defense } = event.runnerPlay;
    const [catcher, receiver] = defense;
    if (!catcher) return undefined;
    arrivals.push({ touch: catcher, point: starts.C, departure: 0, arrival: catcherTime });
    if (receiver && event.runnerPlay.thrown) {
      const point = touchPoint(receiver, reception.point, starts);
      const departure = catcherTime + timing.exchangeMs * playTimeScale;
      const arrival = departure + timing.flightMs * playTimeScale;
      const tag = arrival + timing.tagMs * playTimeScale;
      steps.push(
        { at: departure, point: reception.point },
        { at: arrival, point },
        { at: tag, point },
      );
      arrivals.push({
        touch: receiver,
        point,
        departure: catcherTime,
        movementEnd: arrival,
        arrival: tag,
      });
    }
    return undefined;
  }
  const defense = event.incident?.defense.length
    ? event.incident.defense
    : event.runnerPlay?.defense;
  if (defense) appendDefense(defense, reception, steps, arrivals, catcherTime, { starts });
  return undefined;
}

function appendHomeSteal(event: GameEvent, arrivals: TouchArrival[], starts: typeof fielders) {
  const timing = event.incident?.homeStealTiming;
  if (!timing) return false;
  const touch = event.incident?.defense[0];
  if (touch)
    arrivals.push({
      touch,
      point: starts.C,
      departure: catcherTime,
      arrival: catcherTime + timing.tagMs * playTimeScale,
    });
  return true;
}

function eventRunnerTracks(event: GameEvent, arrivals: readonly TouchArrival[]) {
  const caught =
    Boolean(event.play?.liveBallRulings?.some(({ kind }) => kind === 'secureCatch')) ||
    event.play?.outcome === 'flyout' ||
    event.play?.outcome === 'lineout' ||
    event.play?.outcome === 'sacrificeFly';
  return runnerTracks(
    playedRunners(event),
    arrivals,
    runnerStart(event),
    event.contact,
    caught,
    event.play?.heldRunnerIds,
    event.runnerPlay,
    event.incident?.uncaughtThirdTiming,
    event.play?.liveBallRulings,
    event.incident?.homeStealTiming,
  );
}

function playedRunners(event: GameEvent): readonly RunnerMove[] {
  const steals = event.runnerPlay
    ? [event.runnerPlay, ...(event.runnerPlays ?? [])].map((play) => ({
        playerId: play.runnerId,
        from: play.from,
        to: play.to,
        result: play.outcome === 'caughtStealing' ? ('out' as const) : ('safe' as const),
      }))
    : [];
  const prior = mergeIncidentMoves(event.play?.runners ?? [], steals);
  if (event.incident)
    return mergeIncidentMoves(
      prior,
      event.incident.actions.map((action) => ({
        playerId: action.runnerId,
        from: action.from,
        to: action.type === 'out' ? action.at : action.to,
        result:
          action.type === 'out'
            ? ('out' as const)
            : action.to === 4
              ? ('run' as const)
              : ('safe' as const),
      })),
    );
  return prior;
}

function mergeIncidentMoves(
  prior: readonly RunnerMove[],
  incidents: readonly RunnerMove[],
): RunnerMove[] {
  const result = [...prior];
  for (const move of incidents) {
    const index = result.findIndex((existing) => existing.playerId === move.playerId);
    if (index < 0) result.push(move);
    else if (result[index].to === move.from) result[index] = { ...move, from: result[index].from };
  }
  return result;
}

function runnerStart(event: GameEvent) {
  if (!event.pitch) return 0;
  if (event.incident?.homeStealTiming) return pitchTime;
  return event.runnerPlay ||
    event.pitch?.outcome === 'inPlay' ||
    event.pitch?.outcome === 'hitByPitch'
    ? pitchTime
    : catcherTime;
}

function timedFielding(elapsed: number) {
  return pitchTime + elapsed * playTimeScale;
}

function contactFlight(
  contact: BattedBall,
  plate: FieldPoint,
  first?: DefensiveTouch,
  context?: FrozenParkContext,
) {
  const point = projectField(contact);
  const control = flightControl(contact);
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
    context,
  );
  if (!recovery) return { steps: [landing], pickup: landing, path };

  const pickupPoint = projectField(recovery.point);
  const pickup = { point: pickupPoint, at: timedFielding(recovery.time * 1000) };
  return { steps: [landing, pickup], pickup, path };
}

function flightControl(contact: BattedBall): FieldPoint {
  const angle = (Math.max(0, contact.launchAngle) * Math.PI) / 180;
  const height = (Math.tan(angle) * Math.hypot(contact.x, contact.y)) / 2;
  const point = projectField({ x: contact.x / 2, y: contact.y / 2 }, height);
  // Keep high flies visible without changing their landing point or modeled carry.
  return { ...point, y: Math.max(60, point.y) };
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
  {
    timing,
    rolled = false,
    forceRace,
    starts = fielders,
  }: {
    timing?: FieldingTiming;
    rolled?: boolean;
    forceRace?: BattedBall['forceRace'];
    starts?: typeof fielders;
  } = {},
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
    point: touchPoint(first, hit.point, starts),
    arrival: possession,
    departure: firstDeparture(start, hit.at, timing, rolled),
    movementEnd: timing && !rolled ? timedFielding(timing.arrivalMs) : undefined,
  });
  let lastTime = possession;
  let holder = first.fielder;

  for (const [index, touch] of later.entries()) {
    const point = touchPoint(touch, hit.point, starts);
    const { departure, arrival } = defenseThrowTimes(lastTime, index, timing, forceRace);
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

function defenseThrowTimes(
  possession: number,
  index: number,
  timing?: FieldingTiming,
  race?: BattedBall['forceRace'],
) {
  if (index === 1 && race?.relayReleaseMs !== undefined && race.firstMs !== undefined)
    return { departure: timedFielding(race.relayReleaseMs), arrival: timedFielding(race.firstMs) };
  return throwTimes(possession, index === 0 ? timing : undefined);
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

function touchPoint(
  { at, fielder }: DefensiveAssignment,
  contact: FieldPoint,
  starts: typeof fielders,
): FieldPoint {
  if (at.kind === 'base') return fieldBases[at.base];
  if (at.kind === 'point') return projectField(at.point);
  return at.kind === 'contact' ? contact : starts[fielder];
}

type FielderTracks = Map<FieldingPosition, { start: FieldPoint; steps: MotionStep[] }>;

function fielderTracks(arrivals: readonly TouchArrival[], starts: typeof fielders): FielderTracks {
  const tracks: FielderTracks = new Map();

  for (const { touch, point, departure, arrival, movementEnd } of arrivals) {
    const track = tracks.get(touch.fielder) ?? { start: starts[touch.fielder], steps: [] };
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
  starts: typeof fielders,
  context?: FrozenParkContext,
) {
  const backups = new Set<FieldingPosition>();
  const shades = new Set<FieldingPosition>();
  for (const assignment of coverage) {
    const { fielder } = assignment;
    if (tracks.has(fielder)) continue;
    const destination = coverageDestination(assignment);
    if (!destination) continue;
    const deadline = arrivalAtBase(arrivals, destination.base);
    const reach = timedFielding(fielderTravelSeconds(fielder, destination.point, context) * 1000);
    const start = starts[fielder];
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
        context,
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
  caught = false,
  heldRunnerIds: readonly string[] = [],
  steal?: GameEvent['runnerPlay'],
  third?: NonNullable<GameEvent['incident']>['uncaughtThirdTiming'],
  rulings?: readonly LiveBallRuling[],
  homeSteal?: NonNullable<GameEvent['incident']>['homeStealTiming'],
): RunnerTrack[] {
  const touch = rulings?.find(({ kind }) => kind === 'firstTouch');
  const tagStart = touch
    ? timedFielding(touch.atMs)
    : contact?.fielder && contact.kind !== 'groundBall'
      ? (arrivals[0]?.arrival ?? defaultStart)
      : defaultStart;
  return moves.map((move) => {
    const startTime = caught && move.from > 0 ? tagStart : defaultStart;
    const appeal = retouchAppeal(rulings, move.playerId);
    if (appeal && move.result === 'out' && move.from === move.to) {
      return retouchTrack(move, defaultStart, tagStart, appeal.atMs, rulings);
    }
    if (move.from === move.to && move.result === 'out')
      return pickoffTrack(move, arrivals, startTime);
    const bases = fieldBases.slice(move.from, move.to + 1);
    const retirement = arrivals.find(({ touch }) => touch.retires === move.playerId);
    const baseTouch = rulings?.find(
      ({ kind, playerId }) => kind === 'baseTouch' && playerId === move.playerId,
    );
    const duration =
      (baseTouch && move.result !== 'out'
        ? timedFielding(baseTouch.atMs) - startTime
        : undefined) ??
      timedRunnerDuration(move, startTime, retirement, steal, third, homeSteal) ??
      runnerDuration(move, retirement, startTime, bases.length, contact);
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
    if (heldRunnerIds.includes(move.playerId) && move.result === 'safe' && move.to < 4) {
      addRetreat(steps, fieldBases[move.to], fieldBases[move.to + 1], arrivals.at(-1)?.arrival);
    }
    return { move, track: { start: bases[0], steps } };
  });
}

function retouchAppeal(rulings: readonly LiveBallRuling[] | undefined, playerId: string) {
  return rulings?.find(
    (ruling) =>
      ruling.kind === 'appeal' && ruling.playerId === playerId && ruling.reason === 'retouch',
  );
}

function retouchTrack(
  move: RunnerMove,
  start: number,
  firstTouch: number,
  appealMs: number,
  rulings?: readonly LiveBallRuling[],
): RunnerTrack {
  const base = fieldBases[move.from];
  const next = fieldBases[move.from + 1];
  const lead = { x: base.x + (next.x - base.x) * 0.12, y: base.y + (next.y - base.y) * 0.12 };
  const departure = rulings?.find(
    ({ kind, playerId }) => kind === 'earlyDeparture' && playerId === move.playerId,
  );
  const touch = rulings?.find(
    ({ kind, playerId }) => kind === 'baseTouch' && playerId === move.playerId,
  );
  return {
    move,
    track: {
      start: base,
      steps: [
        { at: start, point: base },
        ...(departure ? [{ at: timedFielding(departure.atMs), point: base }] : []),
        { at: firstTouch, point: lead },
        ...(touch ? [{ at: timedFielding(touch.atMs), point: next }] : []),
        { at: timedFielding(appealMs), point: lead },
      ],
    },
  };
}

function timedRunnerDuration(
  move: RunnerMove,
  start: number,
  retirement: TouchArrival | undefined,
  steal: GameEvent['runnerPlay'],
  third: NonNullable<GameEvent['incident']>['uncaughtThirdTiming'],
  homeSteal: NonNullable<GameEvent['incident']>['homeStealTiming'],
) {
  if (homeSteal)
    return Math.max(
      0,
      (retirement?.arrival ?? catcherTime + homeSteal.runnerMs * playTimeScale) - start,
    );
  if (third?.race && move.from === 0)
    return Math.max(
      0,
      (retirement?.arrival ?? catcherTime + third.race.runnerArrivalMs * playTimeScale) - start,
    );
  if (steal?.timing && steal.runnerId === move.playerId && !retirement)
    return Math.max(0, catcherTime + steal.timing.runnerArrivalMs * playTimeScale - start);
  return undefined;
}

function pickoffTrack(
  move: RunnerMove,
  arrivals: readonly TouchArrival[],
  start: number,
): RunnerTrack {
  const base = fieldBases[move.from];
  const next = fieldBases[Math.min(4, move.from + 1)];
  const lead = { x: base.x + (next.x - base.x) * 0.12, y: base.y + (next.y - base.y) * 0.12 };
  const arrival =
    arrivals.find(({ touch }) => touch.retires === move.playerId)?.arrival ?? start + 335;
  return {
    move,
    track: {
      start: base,
      steps: [
        { at: start, point: base },
        { at: start + (arrival - start) * 0.3, point: lead },
        { at: arrival, point: base },
      ],
    },
  };
}

function runnerDuration(
  move: RunnerMove,
  retirement: TouchArrival | undefined,
  startTime: number,
  baseCount: number,
  contact?: BattedBall,
) {
  if (retirement) return retirement.arrival - startTime;
  const batterAtFirst =
    move.from === 0 && move.to === 1
      ? (contact?.forceRace?.batterFirstMs ?? contact?.fielding?.runnerArrivalMs)
      : move.from === 1 && move.to === 2
        ? contact?.forceRace?.runnerSecondMs
        : undefined;
  return batterAtFirst === undefined
    ? (baseCount - 1) * 335
    : timedFielding(batterAtFirst) - startTime;
}

function addRetreat(
  steps: MotionStep[],
  base: FieldPoint,
  next: FieldPoint,
  throwArrival?: number,
) {
  const arrived = steps.at(-1)?.at;
  if (arrived === undefined || throwArrival === undefined || throwArrival <= arrived + 100) return;
  const turn = Math.max(arrived + 80, throwArrival - 90);
  steps.push({
    at: turn,
    point: { x: base.x + (next.x - base.x) * 0.25, y: base.y + (next.y - base.y) * 0.25 },
  });
  steps.push({ at: throwArrival + 110, point: base });
}
