import { fieldingLapse } from './lapsing.ts';
import { groundRunner } from '#simulation/differentiation/doldrums';
import { catcherPreparation } from '#simulation/decisions/catchers/guidance';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { baseCoordinates } from '#helpers/field-layout';
import { parkFielderPoint } from '#helpers/parks/geometry';
import type { Random } from '#helpers/random';
import type { FrozenParkContext } from '#models/park';
import { applyParkWall, parkQuirkStrength } from '#simulation/differentiation/park-effects';
import type { ExhibitionTeam, FieldingPosition, LineupPlayer, Player } from '#models/exhibition';
import type {
  BattedBall,
  ContactOutcome,
  FairBall,
  FieldingTiming,
  FieldPoint,
  DefensivePlan,
  BallMotionSegment,
} from '#models/game-result';
import type { ContactPhysicsTuning } from '#simulation/models/contact-physics';
import type { RangeFieldingTuning } from '#simulation/models/fielding-tuning';
import type { ContactTuning } from '#simulation/models/tuning';
import {
  resolveSampledContact,
  sampleContact,
} from '#simulation/decisions/pitch-contact/contact-geometry';
import { boundedRating, shiftProbability } from '#simulation/decisions/pitch-contact/ratings';
import { fielderAt } from '#simulation/rules/assignments';
import {
  wallEncounter,
  wallRebound,
  groundWallRebound,
  flightHeightFeet,
  spectatorCanReach,
} from '#simulation/decisions/air-balls/wall-flight';
import {
  modeledContactDistanceFeet,
  wallDistanceFeet,
  wallHeightFeet,
} from '#helpers/parks/geometry';
import { boundaryDistance, layoutWall } from '#helpers/parks/layout';
import { groundRuleAt } from '#helpers/parks/ground-rules';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import { startingFieldCoordinates } from '#helpers/field-layout';
import { fieldingReferenceKey, neutralFieldingEstimate } from './fielding-reference.ts';

interface RangeFieldingContext {
  readonly umpireRaces?: true;
  readonly umpireBaseRaces?: true;
  readonly defense: ExhibitionTeam;
  readonly batter: LineupPlayer;
  readonly firstOccupied: boolean;
  readonly parkContext?: FrozenParkContext;
  readonly wallPhysics?: true;
  readonly boundary?: V3Tuning['boundary'];
  readonly fieldingEvidence?: true;
  readonly lapsing?: Parameters<typeof fieldingLapse>[1];
}

type RangeOutcome = FairBall | 'reachedOnError';

interface RangeResult {
  readonly outcome: RangeOutcome;
  readonly contact: BattedBall;
  readonly parkGroundError?: BattedBall;
}

interface RangeContactPhysics {
  readonly tuning: ContactPhysicsTuning;
  readonly exitSpeed: number;
  readonly recheckExtraBase: boolean;
  readonly errorIncrease?: number;
  readonly throwRandom?: Random;
  readonly throwErrorChance?: number;
  readonly parkGroundRandom?: Random;
  readonly parkTripleRandom?: Random;
}

const grassPositions = ['LF', 'CF', 'RF'] as const;
const dirtPositions = ['3B', 'SS', '2B', '1B', 'P'] as const;
const groundInterceptions = [0.55, 0.7, 0.85, 1] as const;

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

function distance(a: FieldPoint, b: FieldPoint) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function nearestPosition(
  point: FieldPoint,
  [first, ...others]: readonly [FieldingPosition, ...FieldingPosition[]],
  parkContext?: FrozenParkContext,
  starts?: DefensivePlan['starts'],
) {
  const start = (position: FieldingPosition) =>
    starts?.[position] ?? parkFielderPoint(position, parkContext);
  return others.reduce(
    (nearest, position) =>
      distance(point, start(position)) < distance(point, start(nearest)) ? position : nearest,
    first,
  );
}

function playerAt(team: ExhibitionTeam, position: FieldingPosition) {
  return fielderAt(team, position);
}

function runningTime(length: number, speed: number | undefined, tuning: RangeFieldingTuning) {
  return (
    (length * 1000) / (tuning.travelPerSecond * (1 + tuning.speedEffect * boundedRating(speed)))
  );
}

export function approach(
  position: FieldingPosition,
  player: Player | undefined,
  tuning: RangeFieldingTuning,
  preparation = 0,
  parkContext?: FrozenParkContext,
  starts?: DefensivePlan['starts'],
) {
  const baseline = tuning.reactionMs - tuning.readsEffectMs * boundedRating(player?.traits?.reads);
  const reaction = preparation ? Math.max(0, baseline - preparation) : baseline;
  return {
    reaction,
    arrive: (point: FieldPoint) =>
      reaction +
      runningTime(
        distance(point, starts?.[position] ?? parkFielderPoint(position, parkContext)),
        player?.traits?.speed,
        tuning,
      ),
  };
}

interface Race {
  readonly margin: number;
  readonly setup: number;
}

function rushFactor(setup: number, tuning: RangeFieldingTuning) {
  return 1 + tuning.rushOddsBoost * clamp(1 - setup / tuning.setupWindowMs, 0, 1);
}

function raceOdds(
  race: Race,
  neutralSetup: number,
  handling: number | undefined,
  spread: number,
  baseMisplay: number,
  recovery: number,
  tuning: RangeFieldingTuning,
  misplayScale = 1,
) {
  const clean = linearChance(race.margin, spread);
  const recovered = recovery === Infinity ? 0 : linearChance(race.margin - recovery, spread);
  const baseline = rushFactor(neutralSetup, tuning);
  const adjusted = rushFactor(race.setup, tuning) - tuning.handlingEffect * boundedRating(handling);
  const factor =
    baseline * clamp(adjusted / baseline, 1 / tuning.rareOddsLimit, tuning.rareOddsLimit);
  const normalMisplay = (baseMisplay * factor) / (1 - baseMisplay + baseMisplay * factor);
  const misplay =
    tuning.errorScale === undefined && misplayScale === 1
      ? normalMisplay
      : Math.min(0.999, normalMisplay * (tuning.errorScale ?? 1) * misplayScale);
  return {
    out: clean * (1 - misplay) + recovered * misplay,
    recovered: recovered * misplay,
    lost: (clean - recovered) * misplay,
  };
}

function linearChance(margin: number, spread: number) {
  return clamp(0.5 + margin / (2 * spread), 0, 1);
}

function playRace(
  actual: ReturnType<typeof raceOdds>,
  neutral: ReturnType<typeof raceOdds>,
  tuning: RangeFieldingTuning,
  random: Random,
) {
  const out =
    random() < shiftProbability(neutral.out, actual.out - neutral.out, tuning.commonLimit);
  const misplayChance = out
    ? actual.recovered / Math.max(actual.out, Number.EPSILON)
    : actual.lost / Math.max(1 - actual.out, Number.EPSILON);
  return { out, muff: random() < misplayChance };
}

function alleyEffects(
  contact: BattedBall,
  tuning: RangeFieldingTuning,
  parkContext?: FrozenParkContext,
) {
  const alley = tuning.parkFielding?.triplesAlley;
  if (
    !alley ||
    Math.hypot(contact.x, contact.y) < alley.minimumDistance ||
    Math.abs(contact.x) > contact.y * alley.maximumDirection
  ) {
    return { addedTravel: 0, tripleChance: 0 };
  }
  const strength = parkQuirkStrength(parkContext, 'triplesAlley');
  return {
    addedTravel: alley.addedTravelMs * strength,
    tripleChance: alley.tripleChance * strength,
  };
}

function airResult(
  out: boolean,
  ordinaryOut: string | undefined,
  caughtKind: 'lineout' | 'flyout',
  uncaught: 'single' | 'double' | 'triple',
  tripleChance: number,
  random?: Random,
) {
  if (out) return caughtKind;
  if (
    !ordinaryOut &&
    uncaught !== 'triple' &&
    tripleChance > 0 &&
    random &&
    random() < tripleChance
  )
    return 'triple';
  return uncaught;
}

function airRace(
  contact: BattedBall,
  opportunity: number,
  team: ExhibitionTeam,
  tuning: RangeFieldingTuning,
  random: Random,
  uncaught: 'single' | 'double' | 'triple' = 'single',
  errorIncrease = 0,
  parkContext?: FrozenParkContext,
  parkTripleRandom?: Random,
  assigned?: FieldingPosition,
  recordEvidence = false,
) {
  const fielder =
    assigned ?? nearestPosition(contact, grassPositions, parkContext, team.defensivePlan?.starts);
  const player = playerAt(team, fielder);
  const preparation = catcherPreparation(team, fielder);
  const current = approach(
    fielder,
    player,
    tuning,
    preparation,
    parkContext,
    team.defensivePlan?.starts,
  );
  const { addedTravel, tripleChance } = alleyEffects(contact, tuning, parkContext);
  const arrival = current.arrive(contact) + addedTravel;
  const currentMargin = opportunity - arrival;
  const ordinaryMargin =
    opportunity -
    approach(fielder, undefined, tuning, preparation, parkContext).arrive(contact) -
    addedTravel;
  const { air } = tuning;
  const actual = raceOdds(
    { margin: currentMargin, setup: currentMargin },
    ordinaryMargin,
    player?.fieldingProfile?.handling,
    air.raceSpreadMs,
    Math.min(0.999, air.misplay * fieldingErrorMultiplier(player, errorIncrease)),
    Infinity,
    tuning,
  );
  const neutral = raceOdds(
    { margin: ordinaryMargin, setup: ordinaryMargin },
    ordinaryMargin,
    0,
    air.raceSpreadMs,
    air.misplay,
    Infinity,
    tuning,
  );
  const { out, muff } = playRace(actual, neutral, tuning, random);
  const caughtKind = contact.kind === 'lineDrive' ? 'lineout' : 'flyout';
  const ordinaryOut = muff && ordinaryMargin >= tuning.ordinaryMarginMs ? caughtKind : undefined;
  const possession = out
    ? opportunity
    : Math.max(arrival, opportunity + air.pickupMs) + (muff ? tuning.recoveryMs : 0);
  const timing: FieldingTiming = {
    fielder,
    reactionMs: current.reaction,
    arrivalMs: out ? Math.min(arrival, opportunity) : arrival,
    ballArrivalMs: opportunity,
    possessionMs: possession,
    releaseMs: possession + air.exchangeMs,
    ...(muff ? { misplay: 'muff' } : {}),
    ...(ordinaryOut ? { ordinaryOut } : {}),
    ...(recordEvidence && {
      opportunity: airReference(
        contact,
        opportunity,
        fielder,
        tuning,
        parkContext,
        addedTravel,
        team.defensivePlan?.starts,
        player?.id,
      ),
    }),
  };
  return timedContact(
    contact,
    timing,
    airResult(out, ordinaryOut, caughtKind, uncaught, tripleChance, parkTripleRandom),
  );
}

function neutralAirOut(
  contact: BattedBall,
  opportunity: number,
  position: FieldingPosition,
  tuning: RangeFieldingTuning,
  park: FrozenParkContext | undefined,
  addedTravel: number,
  starts?: DefensivePlan['starts'],
) {
  const arrival =
    approach(position, undefined, tuning, 0, park, starts).arrive(contact) + addedTravel;
  const margin = opportunity - arrival;
  return raceOdds(
    { margin, setup: margin },
    margin,
    0,
    tuning.air.raceSpreadMs,
    tuning.air.misplay,
    Infinity,
    tuning,
  ).out;
}

function airReference(
  contact: BattedBall,
  time: number,
  position: FieldingPosition,
  tuning: RangeFieldingTuning,
  park: FrozenParkContext | undefined,
  addedTravel: number,
  starts: DefensivePlan['starts'] | undefined,
  playerId: string | undefined,
) {
  const start = starts?.[position] ?? parkFielderPoint(position, park);
  const referenceKey = fieldingReferenceKey(
    position,
    contact.kind,
    distance(start, contact),
    time,
    0,
  );
  const baseExpectedOuts = neutralAirOut(
    contact,
    time,
    position,
    tuning,
    park,
    addedTravel,
    starts,
  );
  return {
    version: 1 as const,
    playerId,
    referenceKey,
    baseExpectedOuts,
    expectedOuts: neutralFieldingEstimate(baseExpectedOuts, referenceKey),
  };
}

function interception(end: FieldPoint, rollTime: number, arrive: (point: FieldPoint) => number) {
  for (const fraction of groundInterceptions) {
    const point = { x: end.x * fraction, y: end.y * fraction };
    // A constant-deceleration roll covers more ground early in its travel.
    const ball = groundRollTime(rollTime, fraction);
    const fielder = arrive(point);
    if (fielder <= ball || fraction === 1) return { point, ball, fielder };
  }
  throw new Error('A ground ball must have a final recovery point.');
}

/** Time to a fraction of a constantly decelerating ground ball's path. */
export function groundRollTime(rollMs: number, fraction: number) {
  return rollMs * (1 - Math.sqrt(1 - clamp(fraction, 0, 1)));
}

function groundRoute(
  contact: BattedBall,
  rollTime: number,
  fielder: FieldingPosition,
  tuning: RangeFieldingTuning,
  player?: Player,
  preparation = 0,
  starts?: DefensivePlan['starts'],
) {
  const current = approach(fielder, player, tuning, preparation, undefined, starts);
  const pickup = interception(contact, rollTime, current.arrive);
  const { ground } = tuning;
  const throwDistance = distance(pickup.point, baseCoordinates[1]);
  const carrier = fielder === '1B' && throwDistance <= ground.firstBaseCarryDistance;
  const carryOrThrow = carrier
    ? runningTime(throwDistance, player?.traits?.speed, tuning)
    : (throwDistance * 1000) /
      (ground.throwPerSecond *
        (1 + ground.throwSkillEffect * boundedRating(player?.fieldingProfile?.arm)));
  const possession = Math.max(pickup.ball, pickup.fielder);
  const release =
    possession +
    ground.exchangeMs *
      (1 - ground.throwSkillEffect * boundedRating(player?.fieldingProfile?.exchange));
  return {
    ...pickup,
    reaction: current.reaction,
    carrier,
    possession,
    release,
    first: release + carryOrThrow,
  };
}

function groundRace(
  contact: BattedBall,
  rollTime: number,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  random: Random,
  errorIncrease = 0,
  throwRandom?: Random,
  throwErrorChance = 0,
  fielderOverride?: FieldingPosition,
  recordEvidence = false,
) {
  const fielder =
    fielderOverride ??
    nearestPosition(
      contact,
      dirtPositions,
      context.parkContext,
      context.defense.defensivePlan?.starts,
    );
  const player = playerAt(context.defense, fielder);
  const predictedRunner =
    tuning.ground.runnerMs / (1 + tuning.speedEffect * boundedRating(context.batter.traits?.speed));
  const preparation = catcherPreparation(context.defense, fielder);
  const current = groundRoute(
    contact,
    rollTime,
    fielder,
    tuning,
    player,
    preparation,
    context.defense.defensivePlan?.starts,
  );
  const ordinary = groundRoute(contact, rollTime, fielder, tuning, undefined, preparation);
  // Hold the batter's speed constant when judging the defense's ordinary effort.
  const ordinaryMargin = predictedRunner - ordinary.first;
  const neutralSetup = ordinary.ball - ordinary.fielder;
  const lumpyScale = groundHandlingScale(context, tuning);
  const actual = groundOdds(
    current,
    predictedRunner,
    neutralSetup,
    player?.fieldingProfile?.handling,
    tuning,
    fieldingErrorMultiplier(player, errorIncrease),
    lumpyScale,
  );
  const neutral = groundOdds(
    ordinary,
    tuning.ground.runnerMs,
    neutralSetup,
    0,
    tuning,
    1,
    lumpyScale,
  );
  const result = playRace(actual, neutral, tuning, random);
  const badThrow = throwingError(
    result,
    ordinaryMargin,
    tuning,
    player,
    errorIncrease,
    throwRandom,
    throwErrorChance,
    current.carrier,
  );
  const out = result.out && !badThrow;
  const muff = result.muff;
  const delay = muff ? tuning.recoveryMs : 0;
  const first = current.first + delay;
  const timing: FieldingTiming = {
    fielder,
    reactionMs: current.reaction,
    arrivalMs: current.fielder,
    ballArrivalMs: current.ball,
    ...(recordEvidence && { rollMs: rollTime }),
    possessionMs: current.possession + delay,
    releaseMs: current.release + delay,
    throwArrivalMs: first,
    runnerArrivalMs: out
      ? Math.max(predictedRunner, first + 1)
      : Math.min(predictedRunner, first - 1),
    ...(context.umpireBaseRaces && { physicalRunnerArrivalMs: predictedRunner }),
    ...groundMisplay(badThrow, muff, out, ordinaryMargin, tuning),
    ...(recordEvidence && {
      opportunity: groundReference(
        contact,
        rollTime,
        fielder,
        predictedRunner,
        tuning,
        context.defense.defensivePlan?.starts,
        player?.id,
      ),
    }),
  };
  return timedContact({ ...contact, ...current.point }, timing, out ? 'groundout' : 'single');
}

function groundReference(
  contact: BattedBall,
  time: number,
  position: FieldingPosition,
  runner: number,
  tuning: RangeFieldingTuning,
  starts: DefensivePlan['starts'] | undefined,
  playerId: string | undefined,
) {
  const start = starts?.[position] ?? startingFieldCoordinates[position];
  const route = groundRoute(contact, time, position, tuning, undefined, 0, starts);
  const referenceKey = fieldingReferenceKey(
    position,
    contact.kind,
    distance(start, route.point),
    time,
    distance(route.point, baseCoordinates[1]),
  );
  const baseExpectedOuts = groundOdds(route, runner, route.ball - route.fielder, 0, tuning).out;
  return {
    version: 1 as const,
    playerId,
    referenceKey,
    baseExpectedOuts,
    expectedOuts: neutralFieldingEstimate(baseExpectedOuts, referenceKey),
  };
}

function fieldingErrorMultiplier(player: Player | undefined, increase: number) {
  return (
    (1 + increase * quirkStrength(player ?? {}, 'shakyHands')) * (player?.fieldingErrorScale ?? 1)
  );
}

function groundMisplay(
  badThrow: boolean,
  muff: boolean,
  out: boolean,
  margin: number,
  tuning: RangeFieldingTuning,
): Partial<FieldingTiming> {
  if (badThrow) return { misplay: 'throw', ordinaryOut: 'groundout' };
  if (!muff) return {};
  return {
    misplay: 'muff',
    ...(!out && margin >= tuning.ordinaryMarginMs ? { ordinaryOut: 'groundout' as const } : {}),
  };
}

function throwingError(
  result: { out: boolean; muff: boolean },
  ordinaryMargin: number,
  tuning: RangeFieldingTuning,
  player: Player | undefined,
  errorIncrease: number,
  random?: Random,
  throwErrorChance = 0,
  carrier = false,
) {
  return Boolean(
    !carrier &&
    result.out &&
    !result.muff &&
    ordinaryMargin >= tuning.ordinaryMarginMs &&
    random &&
    random() < throwErrorChance * (1 + errorIncrease * quirkStrength(player ?? {}, 'airMailer')),
  );
}

function groundOdds(
  route: ReturnType<typeof groundRoute>,
  runner: number,
  neutralSetup: number,
  handling: number | undefined,
  tuning: RangeFieldingTuning,
  errorFactor = 1,
  misplayScale = 1,
) {
  const race = { margin: runner - route.first, setup: route.ball - route.fielder };
  return raceOdds(
    race,
    neutralSetup,
    handling,
    tuning.ground.raceSpreadMs,
    Math.min(0.999, tuning.ground.misplay * errorFactor),
    tuning.recoveryMs,
    tuning,
    misplayScale,
  );
}

function timedContact(
  contact: BattedBall,
  fielding: FieldingTiming,
  result: 'single' | 'double' | 'triple' | 'groundout' | 'flyout' | 'lineout',
): { outcome: RangeOutcome; contact: BattedBall } {
  return {
    outcome: fielding.ordinaryOut ? 'reachedOnError' : result,
    contact: {
      ...contact,
      ...(!['single', 'double', 'triple'].includes(result) ? { fielder: fielding.fielder } : {}),
      fielding,
    },
  };
}

function extraBaseQuality(quality: ContactOutcome): 'single' | 'double' | 'triple' {
  return quality === 'double' || quality === 'triple' ? quality : 'single';
}

function supportsRange(quality: ContactOutcome, recheck?: boolean) {
  return (
    quality === 'groundout' ||
    quality === 'flyout' ||
    quality === 'single' ||
    Boolean(recheck && extraBaseQuality(quality) !== 'single')
  );
}

function groundHitQuality(quality: ContactOutcome): quality is 'single' | 'double' | 'triple' {
  return quality === 'single' || quality === 'double' || quality === 'triple';
}

function checkParkGroundHit(
  quality: ContactOutcome,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  physics?: RangeContactPhysics,
) {
  return Boolean(
    tuning.parkFielding &&
    physics?.parkGroundRandom &&
    groundHitQuality(quality) &&
    groundConditionAffected(context),
  );
}

export function resolveRangeFielding(
  quality: ContactOutcome,
  context: RangeFieldingContext,
  contactTuning: ContactTuning,
  tuning: RangeFieldingTuning,
  geometryRandom: Random,
  fieldingRandom: Random,
  physics?: RangeContactPhysics,
): RangeResult | undefined {
  const checkGroundHit = checkParkGroundHit(quality, context, tuning, physics);
  if (
    !context.parkContext &&
    !context.fieldingEvidence &&
    !supportsRange(quality, physics?.recheckExtraBase) &&
    !checkGroundHit
  )
    return undefined;
  const sampled = sampleContact(
    quality,
    contactTuning,
    geometryRandom,
    physics && {
      speed: physics.exitSpeed,
      reference: physics.tuning.referenceExitSpeed,
      distancePerMph: physics.tuning.distancePerMph,
    },
  );
  const virtual = layoutGroundBoundary(
    sampled,
    context,
    tuning,
    geometryRandom,
    fieldingRandom,
    physics,
  );
  if (virtual) return virtual;
  const wallResult = configuredWall(
    sampled.contact,
    context,
    tuning,
    geometryRandom,
    fieldingRandom,
  );
  if (wallResult) return wallResult;
  // New layouts resolve their boundary in the flight path. The legacy clearance
  // check would award a home run at an open field's nominal outline.
  const wall = resolveContactWall(context, quality, sampled.contact);
  if (context.parkContext && wall.outcome === 'homeRun') return wall;
  if (quality === 'homeRun' && !context.parkContext) return resolveSampledContact(quality, sampled);
  if (canSkipRace(quality, context, physics, checkGroundHit, sampled.contact))
    return resolveSampledContact(quality, sampled);
  const raceContext =
    sampled.contact.kind === 'groundBall'
      ? { ...context, batter: groundRunner(context.batter) }
      : context;
  const result = resolveSampledFielding(
    quality,
    sampled,
    raceContext,
    tuning,
    geometryRandom,
    fieldingRandom,
    physics,
  );
  const recorded = recordUnracedOpportunity(
    result,
    sampled,
    raceContext,
    tuning,
    geometryRandom,
    physics,
  );
  const resolved = groundBoundary(sampled, recorded, context, fieldingRandom) ?? recorded;
  return applyFieldingLapse(resolved, context);
}

function applyFieldingLapse(result: RangeResult, context: RangeFieldingContext): RangeResult {
  return context.lapsing && !result.parkGroundError
    ? fieldingLapse(result, context.lapsing)
    : result;
}

/** Record evidence without changing the defender used by play resolution. */
function recordUnracedOpportunity(
  result: RangeResult,
  sampled: ReturnType<typeof sampleContact>,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  random: Random,
  physics?: RangeContactPhysics,
): RangeResult {
  const { contact } = sampled;
  if (!context.fieldingEvidence || result.contact.fielding || result.outcome === 'homeRun')
    return result;
  const starts = context.defense.defensivePlan?.starts;
  if (contact.kind === 'groundBall') {
    const { ground } = tuning;
    const rollMs =
      (ground.rollBaseMs +
        sampled.range * ground.rollPerDistanceMs +
        (2 * random() - 1) * ground.rollJitterMs) *
      groundSpeedFactor(physics) *
      surfaceTimeFactor(context);
    const fielder =
      result.contact.fielder ??
      nearestPosition(contact, dirtPositions, context.parkContext, starts);
    const player = playerAt(context.defense, fielder);
    const runner =
      ground.runnerMs / (1 + tuning.speedEffect * boundedRating(context.batter.traits?.speed));
    return {
      ...result,
      contact: {
        ...result.contact,
        fieldingOpportunity: {
          fielder,
          rollMs,
          opportunity: groundReference(
            contact,
            rollMs,
            fielder,
            runner,
            tuning,
            starts,
            player?.id,
          ),
        },
      },
    };
  }
  if (contact.kind !== 'lineDrive' && contact.kind !== 'flyBall') return result;
  const fielder =
    result.contact.fielder ??
    nearestPosition(contact, [...grassPositions, ...dirtPositions], context.parkContext, starts);
  const player = playerAt(context.defense, fielder);
  const time = airHangTime(contact, tuning, random);
  return {
    ...result,
    contact: {
      ...result.contact,
      fieldingOpportunity: {
        fielder,
        opportunity: airReference(
          contact,
          time,
          fielder,
          tuning,
          context.parkContext,
          0,
          starts,
          player?.id,
        ),
      },
    },
  };
}

function configuredWall(
  contact: BattedBall,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  geometry: Random,
  fielding: Random,
) {
  if (
    (context.wallPhysics ||
      (context.parkContext?.layout && !context.parkContext.layout.legacyWalls)) &&
    context.parkContext?.wallHeights
  )
    return resolveWallFielding(contact, context, tuning, geometry, fielding);
}

function resolveWallFielding(
  contact: BattedBall,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  geometry: Random,
  fielding: Random,
): RangeResult | undefined {
  const park = context.parkContext!;
  // Do not consume a flight draw for a ball that never reaches the wall.
  if (!wallEncounter(contact, park, 1)) return;
  const flight = airHangTime(contact, tuning, geometry);
  const wall = wallEncounter(contact, park, flight);
  if (!wall) return;
  const catchResult = catchBeforeWall(contact, context, tuning, fielding, flight, wall);
  if (catchResult) return catchResult;
  const evidence = {
    point: wall.point,
    heightFeet: wall.height,
    wallFeet: wall.top,
    cleared: wall.clears,
  };
  if (wall.clears) {
    return {
      outcome: 'homeRun',
      contact: {
        ...contact,
        wall: evidence,
        motion: [
          { kind: 'flight', from: baseCoordinates[4], to: contact, startMs: 0, endMs: flight },
        ],
      },
    };
  }
  const lodged = ivyLodging(contact, wall, fielding);
  if (lodged) return lodged;
  const boundary = deadBoundary(contact, context, wall, fielding);
  if (boundary) return boundary;
  const rebound = wallRebound(contact, park, wall, flight);
  return resolveRebound(
    contact,
    context,
    tuning,
    rebound,
    evidence,
    [
      { kind: 'flight', from: baseCoordinates[4], to: wall.point, startMs: 0, endMs: wall.atMs },
      {
        kind: 'flight',
        from: wall.point,
        to: rebound.point,
        startMs: wall.atMs,
        endMs: rebound.endMs,
      },
    ],
    fielding,
  );
}

function deadBoundary(
  contact: BattedBall,
  context: RangeFieldingContext,
  wall: NonNullable<ReturnType<typeof wallEncounter>>,
  random: Random,
): RangeResult | undefined {
  if (!context.boundary) return;
  const rule = groundRuleAt(context.parkContext?.groundRules, wall.point);
  if (rule?.award === 0) return;
  const modern = Boolean(context.parkContext?.layout && !context.parkContext.layout.legacyWalls);
  const kind = rule
    ? 'parkRule'
    : !modern && random() < context.boundary.lodged
      ? 'lodged'
      : undefined;
  if (!kind) return;
  return {
    outcome: 'double',
    contact: {
      ...contact,
      ...wall.point,
      wall: { point: wall.point, heightFeet: wall.height, wallFeet: wall.top, cleared: false },
      boundary: { kind, award: 2, reference: 'timeOfPitch', ...(rule && { ruleName: rule.name }) },
      motion: [
        { kind: 'flight', from: baseCoordinates[4], to: wall.point, startMs: 0, endMs: wall.atMs },
      ],
    },
  };
}

/** Resolve virtual limits even when the ordinary contact does not need a fielding race. */
function layoutGroundBoundary(
  sampled: ReturnType<typeof sampleContact>,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  random: Random,
  fielding: Random,
  physics?: RangeContactPhysics,
): RangeResult | undefined {
  const park = context.parkContext;
  const { contact, range } = sampled;
  if (!park?.layout || park.layout.legacyWalls || contact.kind !== 'groundBall') return;
  const section = layoutWall(park, contact).section;
  if (!section) return;
  const distance = modeledContactDistanceFeet(contact, park);
  const limit = boundaryDistance(park, contact);
  if (distance <= limit || distance <= 0) return;
  const { ground } = tuning;
  const roll =
    (ground.rollBaseMs +
      range * ground.rollPerDistanceMs +
      (2 * random() - 1) * ground.rollJitterMs) *
    groundSpeedFactor(physics) *
    surfaceTimeFactor(context);
  const fraction = limit / distance;
  const at = groundRollTime(roll, fraction);
  const pickup = preBoundaryPickup(contact, context, tuning, roll, fraction, at, fielding);
  if (pickup) return pickup;
  const point = { x: contact.x * fraction, y: contact.y * fraction };
  if (section.type === 'wall' || section.type === 'fence')
    return groundWallFielding(
      contact,
      park,
      context,
      tuning,
      point,
      distance - limit,
      at,
      roll,
      fielding,
    );
  return {
    outcome: 'double',
    contact: {
      ...contact,
      ...point,
      wall: { point, heightFeet: 0, wallFeet: 0, cleared: false },
      boundary: { kind: 'parkRule', award: 2, reference: 'timeOfPitch' },
      motion: [{ kind: 'roll', from: baseCoordinates[4], to: point, startMs: 0, endMs: at }],
    },
  };
}

/** A ground ball can leave the field only after its recorded roll reaches the wall. */
function groundBoundary(
  sampled: ReturnType<typeof sampleContact>,
  result: RangeResult,
  context: RangeFieldingContext,
  random: Random,
): RangeResult | undefined {
  const { contact } = sampled;
  const park = context.parkContext;
  const policy = context.boundary;
  if (park?.layout && !park.layout.legacyWalls) return;
  if (!park || !context.wallPhysics || !policy || !groundBoundaryCandidate(contact, result)) return;
  const distance = modeledContactDistanceFeet(contact, park);
  const wallDistance = wallDistanceFeet(park.wallDistances, contact);
  if (distance < wallDistance || distance <= 0) return;
  const fraction = wallDistance / distance;
  const point = { x: contact.x * fraction, y: contact.y * fraction };
  const rollMs = groundRollDuration(result.contact);
  if (rollMs === undefined) return;
  const atMs = groundRollTime(rollMs, fraction);
  if (
    result.contact.fielding?.possessionMs !== undefined &&
    result.contact.fielding.possessionMs < atMs
  )
    return;
  const award = groundBoundaryAward(park, policy, point, random);
  if (!award) return;
  const { rule, kind } = award;
  return {
    outcome: 'double',
    contact: {
      ...contact,
      ...point,
      wall: {
        point,
        heightFeet: 0,
        wallFeet: park.wallHeights ? wallHeightFeet(park.wallHeights, point) : 0,
        cleared: false,
      },
      boundary: { kind, award: 2, reference: 'timeOfPitch', ...(rule && { ruleName: rule.name }) },
      motion: [
        { kind: 'roll', from: baseCoordinates[4], to: point, startMs: 0, endMs: atMs },
        ...(kind === 'bouncedOut'
          ? [
              {
                kind: 'flight' as const,
                from: point,
                to: { x: point.x * 1.015, y: point.y * 1.015 },
                startMs: atMs,
                endMs: atMs + 100,
              },
            ]
          : []),
      ],
    },
  };
}

function groundRollDuration(contact: BattedBall) {
  return contact.fielding?.rollMs ?? contact.fieldingOpportunity?.rollMs;
}

function groundBoundaryCandidate(contact: BattedBall, result: RangeResult) {
  return contact.kind === 'groundBall' && ['single', 'double', 'triple'].includes(result.outcome);
}

function groundBoundaryKind(roll: number, policy: NonNullable<RangeFieldingContext['boundary']>) {
  if (roll < policy.bouncedOut) return 'bouncedOut';
  if (roll < policy.bouncedOut + policy.lodged) return 'lodged';
}

function wallHitResult(
  point: FieldPoint,
  possession: number,
  ordinaryPossession: number,
  fielder: Player | undefined,
  batter: LineupPlayer,
  tuning: RangeFieldingTuning,
  random: Random,
  muff: boolean,
) {
  const rolls: number[] = [];
  let index = 0;
  const sharedRoll = () => {
    const n = index++;
    return rolls[n] ?? (rolls[n] = random());
  };
  const outcome = wallHitBases(point, possession, fielder, batter, tuning, sharedRoll);
  index = 0;
  const ordinary = muff
    ? wallHitBases(point, ordinaryPossession, fielder, batter, tuning, sharedRoll)
    : outcome;
  const extra =
    (outcome === 'double' && ordinary === 'single') ||
    (outcome === 'triple' && ordinary !== 'triple');
  return { outcome, wallError: muff && extra ? { ordinaryBases: ordinary } : undefined };
}

function catchBeforeWall(
  contact: BattedBall,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  fielding: Random,
  flight: number,
  wall: NonNullable<ReturnType<typeof wallEncounter>>,
): RangeResult | undefined {
  const park = context.parkContext!;
  const carry = modeledContactDistanceFeet(contact, park);
  // Check the descending path before the wall. A late fielder cannot catch the ball.
  const attempted = new Set<FieldingPosition>();
  for (const fraction of [0.82, 0.88, 0.93, 0.97, 0.995]) {
    const point = { x: wall.point.x * fraction, y: wall.point.y * fraction };
    const distance = (carry * wall.atMs * fraction) / flight;
    const height = flightHeightFeet(distance, carry, contact.launchAngle);
    const at = wall.atMs * fraction;
    for (const position of grassPositions) {
      if (attempted.has(position)) continue;
      const player = playerAt(context.defense, position);
      // Faster fielders can reach a little higher on a jump.
      const reach = 10 + boundedRating(player?.traits?.speed);
      if (height > reach) continue;
      const arrival = approach(
        position,
        player,
        tuning,
        catcherPreparation(context.defense, position),
        park,
        context.defense.defensivePlan?.starts,
      ).arrive(point);
      // A jump needs time to set. The warning track gives a short route adjustment.
      const jump = height > 7 ? tuning.ground.exchangeMs / 2 : 0;
      const track = Math.min(1, Math.hypot(point.x - wall.point.x, point.y - wall.point.y) / 0.04);
      if (arrival + jump + ((1 - track) * tuning.ground.exchangeMs) / 4 > at) continue;
      attempted.add(position);
      const caught = airRace(
        { ...contact, ...point },
        at,
        context.defense,
        tuning,
        fielding,
        'double',
        0,
        park,
        undefined,
        position,
      );
      if (caught.outcome === 'flyout' || caught.outcome === 'lineout') {
        const prevented = spectatorInterference(
          context,
          park,
          wall,
          point,
          distance,
          height,
          fielding,
        );
        if (prevented) {
          return {
            outcome: 'flyout',
            contact: {
              ...caught.contact,
              fielding: undefined,
              fieldingOpportunity: undefined,
              spectatorInterference: {
                point,
                spectatorPoint: wall.point,
                atMs: at,
                fielder: position,
                fielderId: player?.id ?? position,
                wouldClearWall: wall.clears,
              },
              motion: [
                { kind: 'flight', from: baseCoordinates[4], to: point, startMs: 0, endMs: at },
              ],
            },
          };
        }
        return {
          ...caught,
          contact: {
            ...caught.contact,
            wall: {
              point: wall.point,
              heightFeet: wall.height,
              wallFeet: wall.top,
              cleared: wall.clears,
              robbed: wall.clears,
            },
            motion: [
              { kind: 'flight', from: baseCoordinates[4], to: point, startMs: 0, endMs: at },
            ],
          },
        };
      }
    }
  }
  return undefined;
}

function wallHomeRace(
  point: FieldPoint,
  possession: number,
  fielder: Player | undefined,
  batter: LineupPlayer,
  tuning: RangeFieldingTuning,
  random: Random,
  physical?: true,
): NonNullable<BattedBall['insidePark']> | undefined {
  const { ground } = tuning;
  const leg = ground.runnerMs / (1 + tuning.speedEffect * boundedRating(batter.traits?.speed));
  const runnerHomeMs = 4 * leg + 3 * ground.exchangeMs;
  const throwSpeed =
    ground.throwPerSecond *
    (1 + ground.throwSkillEffect * boundedRating(fielder?.fieldingProfile?.arm));
  const tagMs =
    possession +
    ground.exchangeMs +
    (1000 * distance(point, baseCoordinates[4])) / throwSpeed +
    ground.exchangeMs / 2;
  // A runner holds at third when the throw is comfortably ahead.
  if (runnerHomeMs > tagMs + ground.raceSpreadMs) return;
  const safe = random() < linearChance(tagMs - runnerHomeMs, ground.raceSpreadMs);
  return {
    runnerHomeMs: physical
      ? runnerHomeMs
      : safe
        ? Math.min(runnerHomeMs, Math.max(0, tagMs - 1))
        : Math.max(runnerHomeMs, tagMs + 1),
    tagMs,
    result: (physical ? runnerHomeMs <= tagMs : safe) ? 'safe' : 'out',
  };
}

function wallHitBases(
  point: FieldPoint,
  possession: number,
  player: Player | undefined,
  batter: LineupPlayer,
  tuning: RangeFieldingTuning,
  random: Random,
): 'single' | 'double' | 'triple' {
  const { ground } = tuning;
  const runner = ground.runnerMs / (1 + tuning.speedEffect * boundedRating(batter.traits?.speed));
  const speed =
    ground.throwPerSecond *
    (1 + ground.throwSkillEffect * boundedRating(player?.fieldingProfile?.arm));
  const toBase = (base: 2 | 3) =>
    possession + ground.exchangeMs + (1000 * distance(point, baseCoordinates[base])) / speed;
  // The runner travels one base path per base. Allow time to turn at each bag.
  if (random() >= linearChance(toBase(2) - (runner * 2 + ground.exchangeMs), ground.raceSpreadMs))
    return 'single';
  if (
    random() >= linearChance(toBase(3) - (runner * 3 + 2 * ground.exchangeMs), ground.raceSpreadMs)
  )
    return 'double';
  return 'triple';
}

function resolveSampledFielding(
  quality: ContactOutcome,
  sampled: ReturnType<typeof sampleContact>,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  geometryRandom: Random,
  fieldingRandom: Random,
  physics?: RangeContactPhysics,
): RangeResult {
  const { contact, range } = sampled;
  const ground = resolveGroundFielding(
    quality,
    sampled,
    context,
    tuning,
    geometryRandom,
    fieldingRandom,
    physics,
  );
  if (ground) return ground;
  if (quality !== 'homeRun' && !supportsRange(quality, physics?.recheckExtraBase))
    return resolveSampledContact(quality, sampled);
  if (
    (contact.kind === 'lineDrive' || contact.kind === 'flyBall') &&
    range >= tuning.air.startDistance
  ) {
    const opportunity = airHangTime(contact, tuning, geometryRandom);
    return airRace(
      contact,
      opportunity,
      context.defense,
      tuning,
      fieldingRandom,
      quality === 'homeRun' ? 'double' : extraBaseQuality(quality),
      physics?.errorIncrease,
      context.parkContext,
      physics?.parkTripleRandom,
      undefined,
      Boolean(context.fieldingEvidence),
    );
  }

  return resolveSampledContact(quality === 'homeRun' ? 'flyout' : quality, sampled);
}

export function airHangTime(contact: BattedBall, tuning: RangeFieldingTuning, random: Random) {
  const air = tuning.air;
  return (
    air.hangBaseMs +
    contact.launchAngle * air.hangPerDegreeMs +
    (2 * random() - 1) * air.hangJitterMs
  );
}

function resolveGroundFielding(
  quality: ContactOutcome,
  sampled: ReturnType<typeof sampleContact>,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  geometryRandom: Random,
  fieldingRandom: Random,
  physics?: RangeContactPhysics,
) {
  const parkRandom = parkGroundDraw(quality, context, tuning, physics);
  if (sampled.contact.kind !== 'groundBall') return undefined;
  if (!needsGroundRace(quality, context, Boolean(parkRandom))) {
    const lapse = occupiedLapseRace(quality, sampled, context, tuning, physics);
    if (lapse) return lapse;
    if (context.umpireBaseRaces && context.firstOccupied && quality === 'groundout') {
      const { ground } = tuning;
      const roll =
        (ground.rollBaseMs +
          sampled.range * ground.rollPerDistanceMs +
          (2 * geometryRandom() - 1) * ground.rollJitterMs) *
        groundSpeedFactor(physics) *
        surfaceTimeFactor(context);
      const fielder = nearestPosition(
        sampled.contact,
        dirtPositions,
        context.parkContext,
        context.defense.defensivePlan?.starts,
      );
      const route = groundRoute(
        sampled.contact,
        roll,
        fielder,
        tuning,
        playerAt(context.defense, fielder),
        catcherPreparation(context.defense, fielder),
        context.defense.defensivePlan?.starts,
      );
      const clean = resolveSampledContact(quality, sampled);
      return {
        ...clean,
        contact: {
          ...clean.contact,
          fielder,
          firstBaseRace: {
            runnerMs:
              ground.runnerMs /
              (1 + tuning.speedEffect * boundedRating(context.batter.traits?.speed)),
            defenseMs: route.first,
          },
        },
      };
    }
    return undefined;
  }
  const { ground } = tuning;
  const rollTime =
    ground.rollBaseMs +
    sampled.range * ground.rollPerDistanceMs +
    (2 * geometryRandom() - 1) * ground.rollJitterMs;
  const result = groundRace(
    sampled.contact,
    rollTime * groundSpeedFactor(physics) * surfaceTimeFactor(context),
    context,
    tuning,
    parkRandom ?? fieldingRandom,
    physics?.errorIncrease,
    parkRandom ? undefined : physics?.throwRandom,
    parkRandom ? undefined : physics?.throwErrorChance,
    forceCandidateFielder(parkRandom, quality, sampled),
    Boolean(context.fieldingEvidence),
  );
  if (!parkRandom) return result;
  if (quality === 'groundout') {
    const clean = resolveSampledContact(quality, sampled);
    return result.outcome === 'reachedOnError'
      ? { ...clean, parkGroundError: result.contact }
      : clean;
  }
  return groundHitQuality(quality) ? groundHit(quality, sampled, result) : undefined;
}

// Evaluate an occupied-base lapse without changing the ordinary play when no lapse occurs.
function occupiedLapseRace(
  quality: ContactOutcome,
  sampled: ReturnType<typeof sampleContact>,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  physics?: RangeContactPhysics,
): RangeResult | undefined {
  const lapse = context.lapsing;
  if (!lapse || quality !== 'groundout') return;
  const position = nearestPosition(
    sampled.contact,
    dirtPositions,
    context.parkContext,
    context.defense.defensivePlan?.starts,
  );
  if (!quirkStrength(playerAt(context.defense, position) ?? {}, 'lapsing')) return;
  const { ground } = tuning;
  const rollTime =
    (ground.rollBaseMs +
      sampled.range * ground.rollPerDistanceMs +
      (2 * lapse.race() - 1) * ground.rollJitterMs) *
    groundSpeedFactor(physics) *
    surfaceTimeFactor(context);
  const race = groundRace(
    sampled.contact,
    rollTime,
    context,
    tuning,
    lapse.race,
    physics?.errorIncrease,
    undefined,
    undefined,
    position,
    Boolean(context.fieldingEvidence),
  );
  const resolved = fieldingLapse(race, lapse);
  return resolved !== race ? resolved : undefined;
}

function needsGroundRace(
  quality: ContactOutcome,
  context: RangeFieldingContext,
  parkRandom: boolean,
) {
  return (quality === 'groundout' && !context.firstOccupied) || parkRandom;
}

function forceCandidateFielder(
  parkRandom: Random | undefined,
  quality: ContactOutcome,
  sampled: ReturnType<typeof sampleContact>,
) {
  return parkRandom && quality === 'groundout'
    ? resolveSampledContact(quality, sampled).contact.fielder
    : undefined;
}

function parkGroundDraw(
  quality: ContactOutcome,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  physics?: RangeContactPhysics,
) {
  return tuning.parkFielding &&
    groundConditionAffected(context) &&
    (groundHitQuality(quality) || (quality === 'groundout' && context.firstOccupied))
    ? physics?.parkGroundRandom
    : undefined;
}

function groundSpeedFactor(physics?: RangeContactPhysics) {
  return physics
    ? clamp(
        1 -
          (physics.exitSpeed - physics.tuning.referenceExitSpeed) * physics.tuning.groundTimePerMph,
        0.75,
        1.25,
      )
    : 1;
}

function groundHit(
  quality: 'single' | 'double' | 'triple',
  sampled: ReturnType<typeof sampleContact>,
  result: ReturnType<typeof groundRace>,
) {
  const timing = result.contact.fielding;
  if (timing?.misplay !== 'muff') return resolveSampledContact(quality, sampled);
  return {
    outcome: quality,
    contact: {
      ...sampled.contact,
      x: result.contact.x,
      y: result.contact.y,
      fielding: {
        fielder: timing.fielder,
        reactionMs: timing.reactionMs,
        arrivalMs: timing.arrivalMs,
        ballArrivalMs: timing.ballArrivalMs,
        possessionMs: timing.possessionMs,
        misplay: 'muff' as const,
      },
    },
  };
}

function groundConditionAffected(context: RangeFieldingContext) {
  const surface = context.parkContext?.surface;
  return surface
    ? surface.condition < 90
    : parkQuirkStrength(context.parkContext, 'lumpyGrass') > 0;
}

function surfaceTimeFactor(context: RangeFieldingContext) {
  return context.parkContext?.surface?.type === 'turf' ? 1 / 1.05 : 1;
}

function groundHandlingScale(context: RangeFieldingContext, tuning: RangeFieldingTuning) {
  const surface = context.parkContext?.surface;
  if (surface) return 1 + Math.min(0.3, (0.54 * Math.max(0, 90 - surface.condition)) / 90);
  return (
    1 +
    ((tuning.parkFielding?.lumpyGrassMisplayScale ?? 1) - 1) *
      parkQuirkStrength(context.parkContext, 'lumpyGrass')
  );
}

function resolveContactWall(
  context: RangeFieldingContext,
  quality: ContactOutcome,
  contact: BattedBall,
): RangeResult {
  if (context.parkContext?.layout && !context.parkContext.layout.legacyWalls)
    return { outcome: quality === 'homeRun' ? 'flyout' : quality, contact };
  return applyParkWall(context.parkContext, quality, contact);
}

function ivyLodging(
  contact: BattedBall,
  wall: NonNullable<ReturnType<typeof wallEncounter>>,
  fielding: Random,
): RangeResult | undefined {
  // An enabled ivy section can lodge. Otherwise it remains a live physical wall.
  if (wall.section?.ivyAward && wall.section.material === 'ivy' && fielding() < 0.02) {
    return {
      outcome: 'double',
      contact: {
        ...contact,
        ...wall.point,
        wall: { point: wall.point, heightFeet: wall.height, wallFeet: wall.top, cleared: false },
        boundary: { kind: 'lodged', award: 2, reference: 'timeOfPitch' },
        motion: [
          {
            kind: 'flight',
            from: baseCoordinates[4],
            to: wall.point,
            startMs: 0,
            endMs: wall.atMs,
          },
        ],
      },
    };
  }
}

function groundBoundaryAward(
  park: FrozenParkContext,
  policy: RangeFieldingContext['boundary'],
  point: FieldPoint,
  random: Random,
) {
  const rule = groundRuleAt(park.groundRules, point);
  if (rule?.award === 0) return;
  const roll = rule ? 0 : random();
  const kind = rule ? 'parkRule' : policy ? groundBoundaryKind(roll, policy) : undefined;
  if (!kind) return;
  return kind ? ({ rule, kind } as const) : undefined;
}

function groundWallHeight(
  park: FrozenParkContext,
  section: ReturnType<typeof layoutWall>['section'],
  point: FieldPoint,
  modern: boolean,
) {
  return (
    (modern ? section?.height : undefined) ??
    (park.wallHeights ? wallHeightFeet(park.wallHeights, point) : 0)
  );
}

function spectatorInterference(
  context: RangeFieldingContext,
  park: FrozenParkContext,
  wall: NonNullable<ReturnType<typeof wallEncounter>>,
  point: FieldPoint,
  distance: number,
  height: number,
  fielding: Random,
) {
  const policy = context.boundary;
  const reach = policy?.spectatorReachFeet ?? 0;
  const prevented =
    !wall.virtual &&
    policy?.spectatorReachChance &&
    spectatorCanReach(layoutWall(park, point).distance - distance, height, wall.top, reach) &&
    fielding() < policy.spectatorReachChance;
  return prevented;
}

function canSkipRace(
  quality: ContactOutcome,
  context: RangeFieldingContext,
  physics: RangeContactPhysics | undefined,
  checkGroundHit: boolean,
  contact: BattedBall,
) {
  return (
    quality !== 'homeRun' &&
    !supportsRange(quality, physics?.recheckExtraBase) &&
    !context.fieldingEvidence &&
    !(checkGroundHit && contact.kind === 'groundBall')
  );
}

function wallReturnRace(
  outcome: string,
  muff: boolean,
  point: FieldPoint,
  possession: number,
  player: Player | undefined,
  batter: LineupPlayer,
  tuning: RangeFieldingTuning,
  random: Random,
  physical?: true,
) {
  return outcome === 'triple' && !muff
    ? wallHomeRace(point, possession, player, batter, tuning, random, physical)
    : undefined;
}

function groundWallFielding(
  contact: BattedBall,
  park: FrozenParkContext,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  point: FieldPoint,
  remaining: number,
  at: number,
  roll: number,
  random: Random,
): RangeResult {
  const section = layoutWall(park, contact).section;
  const wall = {
    point,
    heightFeet: 0,
    wallFeet: groundWallHeight(park, section, point, true),
    cleared: false,
  };
  const rule = groundRuleAt(park.groundRules, point);
  const lodged = section?.material === 'ivy' && section.ivyAward && random() < 0.02;
  if (rule?.award === 2 || lodged)
    return {
      outcome: 'double',
      contact: {
        ...contact,
        ...point,
        wall,
        boundary: {
          kind: lodged ? 'lodged' : 'parkRule',
          award: 2,
          reference: 'timeOfPitch',
          ...(rule && { ruleName: rule.name }),
        },
        motion: [{ kind: 'roll', from: baseCoordinates[4], to: point, startMs: 0, endMs: at }],
      },
    };
  const rebound = groundWallRebound(contact, park, remaining, at, roll);
  return resolveRebound(
    contact,
    context,
    tuning,
    rebound,
    wall,
    [
      { kind: 'roll', from: baseCoordinates[4], to: point, startMs: 0, endMs: at },
      { kind: 'roll', from: point, to: rebound.point, startMs: at, endMs: rebound.endMs },
    ],
    random,
  );
}

/** A reachable ball can still be missed. Only a secure pickup stops the wall path. */
function preBoundaryPickup(
  contact: BattedBall,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  roll: number,
  fraction: number,
  at: number,
  fielding: Random,
): RangeResult | undefined {
  const park = context.parkContext;
  const candidates = [...dirtPositions, ...grassPositions, 'C' as const]
    .flatMap((position) => {
      const player = playerAt(context.defense, position);
      if (!player) return [];
      const route = approach(
        position,
        player,
        tuning,
        0,
        park,
        context.defense.defensivePlan?.starts,
      );
      const pickup = interception(contact, roll, route.arrive);
      return pickup.fielder <= pickup.ball &&
        pickup.ball < at &&
        Math.hypot(pickup.point.x, pickup.point.y) < Math.hypot(contact.x, contact.y) * fraction
        ? [{ position, time: pickup.ball }]
        : [];
    })
    .sort((a, b) => a.time - b.time);
  if (!candidates.length) return;
  const result = groundRace(
    contact,
    roll,
    { ...context, batter: groundRunner(context.batter) },
    tuning,
    fielding,
    0,
    undefined,
    0,
    candidates[0].position,
    true,
  );
  const timing = result.contact.fielding;
  if (timing?.misplay || timing?.possessionMs === undefined || timing.possessionMs >= at) return;
  return result;
}

/** Resolve retrieval and the home race identically for airborne and rolling rebounds. */
function resolveRebound(
  contact: BattedBall,
  context: RangeFieldingContext,
  tuning: RangeFieldingTuning,
  rebound: { point: FieldPoint; endMs: number },
  wall: NonNullable<BattedBall['wall']>,
  motion: readonly BallMotionSegment[],
  fielding: Random,
): RangeResult {
  const park = context.parkContext!;
  const position = nearestPosition(
    rebound.point,
    grassPositions,
    park,
    context.defense.defensivePlan?.starts,
  );
  const player = playerAt(context.defense, position);
  const route = approach(position, player, tuning, 0, park, context.defense.defensivePlan?.starts);
  const arrival = route.arrive(rebound.point);
  const muff =
    fielding() <
    Math.max(0, tuning.air.misplay * (1 - boundedRating(player?.fieldingProfile?.handling)));
  const possession = Math.max(arrival, rebound.endMs) + (muff ? tuning.recoveryMs : 0);
  const pickup = wallHitResult(
    rebound.point,
    possession,
    Math.max(arrival, rebound.endMs),
    player,
    context.batter,
    tuning,
    fielding,
    muff,
  );
  const home = wallReturnRace(
    pickup.outcome,
    muff,
    rebound.point,
    possession,
    player,
    context.batter,
    tuning,
    fielding,
    context.umpireRaces,
  );
  const outcome = home?.result === 'safe' ? 'homeRun' : pickup.outcome;
  return {
    outcome,
    contact: {
      ...contact,
      ...rebound.point,
      wall,
      ...(home && { insidePark: home }),
      ...(pickup.wallError && { wallError: pickup.wallError }),
      fielding: {
        fielder: position,
        reactionMs: route.reaction,
        arrivalMs: arrival,
        ballArrivalMs: rebound.endMs,
        possessionMs: possession,
        ...(home && {
          releaseMs: possession + tuning.ground.exchangeMs,
          throwArrivalMs: home.tagMs - tuning.ground.exchangeMs / 2,
        }),
        ...(muff && { misplay: 'muff' as const }),
      },
      motion: [
        ...motion,
        ...(home
          ? [
              {
                kind: 'throw' as const,
                from: rebound.point,
                to: baseCoordinates[4],
                startMs: possession + tuning.ground.exchangeMs,
                endMs: home.tagMs - tuning.ground.exchangeMs / 2,
              },
            ]
          : []),
      ],
    },
  };
}
