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

interface RangeFieldingContext {
  readonly defense: ExhibitionTeam;
  readonly batter: LineupPlayer;
  readonly firstOccupied: boolean;
  readonly parkContext?: FrozenParkContext;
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
) {
  return others.reduce(
    (nearest, position) =>
      distance(point, parkFielderPoint(position, parkContext)) <
      distance(point, parkFielderPoint(nearest, parkContext))
        ? position
        : nearest,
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

function approach(
  position: FieldingPosition,
  player: Player | undefined,
  tuning: RangeFieldingTuning,
  preparation = 0,
  parkContext?: FrozenParkContext,
) {
  const baseline = tuning.reactionMs - tuning.readsEffectMs * boundedRating(player?.traits?.reads);
  const reaction = preparation ? Math.max(0, baseline - preparation) : baseline;
  return {
    reaction,
    arrive: (point: FieldPoint) =>
      reaction +
      runningTime(
        distance(point, parkFielderPoint(position, parkContext)),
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
) {
  const fielder = nearestPosition(contact, grassPositions, parkContext);
  const player = playerAt(team, fielder);
  const preparation = catcherPreparation(team, fielder);
  const current = approach(fielder, player, tuning, preparation, parkContext);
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
  };
  return timedContact(
    contact,
    timing,
    airResult(out, ordinaryOut, caughtKind, uncaught, tripleChance, parkTripleRandom),
  );
}

function interception(end: FieldPoint, rollTime: number, arrive: (point: FieldPoint) => number) {
  for (const fraction of groundInterceptions) {
    const point = { x: end.x * fraction, y: end.y * fraction };
    // A constant-deceleration roll covers more ground early in its travel.
    const ball = rollTime * (1 - Math.sqrt(1 - fraction));
    const fielder = arrive(point);
    if (fielder <= ball || fraction === 1) return { point, ball, fielder };
  }
  throw new Error('A ground ball must have a final recovery point.');
}

function groundRoute(
  contact: BattedBall,
  rollTime: number,
  fielder: FieldingPosition,
  tuning: RangeFieldingTuning,
  player?: Player,
  preparation = 0,
) {
  const current = approach(fielder, player, tuning, preparation);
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
) {
  const fielder = fielderOverride ?? nearestPosition(contact, dirtPositions);
  const player = playerAt(context.defense, fielder);
  const predictedRunner =
    tuning.ground.runnerMs / (1 + tuning.speedEffect * boundedRating(context.batter.traits?.speed));
  const preparation = catcherPreparation(context.defense, fielder);
  const current = groundRoute(contact, rollTime, fielder, tuning, player, preparation);
  const ordinary = groundRoute(contact, rollTime, fielder, tuning, undefined, preparation);
  // Hold the batter's speed constant when judging the defense's ordinary effort.
  const ordinaryMargin = predictedRunner - ordinary.first;
  const neutralSetup = ordinary.ball - ordinary.fielder;
  const lumpyScale =
    1 +
    ((tuning.parkFielding?.lumpyGrassMisplayScale ?? 1) - 1) *
      parkQuirkStrength(context.parkContext, 'lumpyGrass');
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
    possessionMs: current.possession + delay,
    releaseMs: current.release + delay,
    throwArrivalMs: first,
    runnerArrivalMs: out
      ? Math.max(predictedRunner, first + 1)
      : Math.min(predictedRunner, first - 1),
    ...groundMisplay(badThrow, muff, out, ordinaryMargin, tuning),
  };
  return timedContact({ ...contact, ...current.point }, timing, out ? 'groundout' : 'single');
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
    parkQuirkStrength(context.parkContext, 'lumpyGrass') > 0,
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
  if (!context.parkContext && !supportsRange(quality, physics?.recheckExtraBase) && !checkGroundHit)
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
  const wall = applyParkWall(context.parkContext, quality, sampled.contact);
  if (context.parkContext && wall.outcome === 'homeRun') return wall;
  if (
    quality !== 'homeRun' &&
    !supportsRange(quality, physics?.recheckExtraBase) &&
    !(checkGroundHit && sampled.contact.kind === 'groundBall')
  )
    return resolveSampledContact(quality, sampled);
  return resolveSampledFielding(
    quality,
    sampled,
    context,
    tuning,
    geometryRandom,
    fieldingRandom,
    physics,
  );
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
  if (
    sampled.contact.kind !== 'groundBall' ||
    (!(quality === 'groundout' && !context.firstOccupied) && !parkRandom)
  )
    return undefined;
  const { ground } = tuning;
  const rollTime =
    ground.rollBaseMs +
    sampled.range * ground.rollPerDistanceMs +
    (2 * geometryRandom() - 1) * ground.rollJitterMs;
  const result = groundRace(
    sampled.contact,
    rollTime * groundSpeedFactor(physics),
    context,
    tuning,
    parkRandom ?? fieldingRandom,
    physics?.errorIncrease,
    parkRandom ? undefined : physics?.throwRandom,
    parkRandom ? undefined : physics?.throwErrorChance,
    forceCandidateFielder(parkRandom, quality, sampled),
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
    parkQuirkStrength(context.parkContext, 'lumpyGrass') > 0 &&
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
