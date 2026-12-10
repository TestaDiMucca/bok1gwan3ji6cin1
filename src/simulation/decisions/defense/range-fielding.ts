import { catcherPreparation } from '#simulation/decisions/catchers/guidance';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { baseCoordinates, startingFieldCoordinates } from '#helpers/field-layout';
import type { Random } from '#helpers/random';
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

interface RangeFieldingContext {
  readonly defense: ExhibitionTeam;
  readonly batter: LineupPlayer;
  readonly firstOccupied: boolean;
}

type RangeOutcome = FairBall | 'reachedOnError';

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
) {
  return others.reduce(
    (nearest, position) =>
      distance(point, startingFieldCoordinates[position]) <
      distance(point, startingFieldCoordinates[nearest])
        ? position
        : nearest,
    first,
  );
}

function playerAt(team: ExhibitionTeam, position: FieldingPosition) {
  return position === 'P'
    ? team.startingPitcher
    : team.lineup.find((player) => player.position === position);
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
) {
  const baseline = tuning.reactionMs - tuning.readsEffectMs * boundedRating(player?.traits?.reads);
  const reaction = preparation ? Math.max(0, baseline - preparation) : baseline;
  return {
    reaction,
    arrive: (point: FieldPoint) =>
      reaction +
      runningTime(
        distance(point, startingFieldCoordinates[position]),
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
) {
  const clean = linearChance(race.margin, spread);
  const recovered = recovery === Infinity ? 0 : linearChance(race.margin - recovery, spread);
  const baseline = rushFactor(neutralSetup, tuning);
  const adjusted = rushFactor(race.setup, tuning) - tuning.handlingEffect * boundedRating(handling);
  const factor =
    baseline * clamp(adjusted / baseline, 1 / tuning.rareOddsLimit, tuning.rareOddsLimit);
  const misplay = (baseMisplay * factor) / (1 - baseMisplay + baseMisplay * factor);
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

function airRace(
  contact: BattedBall,
  opportunity: number,
  team: ExhibitionTeam,
  tuning: RangeFieldingTuning,
  random: Random,
  uncaught: 'single' | 'double' | 'triple' = 'single',
  errorIncrease = 0,
) {
  const fielder = nearestPosition(contact, grassPositions);
  const player = playerAt(team, fielder);
  const preparation = catcherPreparation(team, fielder);
  const current = approach(fielder, player, tuning, preparation);
  const arrival = current.arrive(contact);
  const currentMargin = opportunity - arrival;
  const ordinaryMargin =
    opportunity - approach(fielder, undefined, tuning, preparation).arrive(contact);
  const { air } = tuning;
  const actual = raceOdds(
    { margin: currentMargin, setup: currentMargin },
    ordinaryMargin,
    player?.fieldingProfile?.handling,
    air.raceSpreadMs,
    Math.min(0.999, air.misplay * (1 + errorIncrease * quirkStrength(player ?? {}, 'shakyHands'))),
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
  return timedContact(contact, timing, out ? caughtKind : uncaught);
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
) {
  const fielder = nearestPosition(contact, dirtPositions);
  const player = playerAt(context.defense, fielder);
  const predictedRunner =
    tuning.ground.runnerMs / (1 + tuning.speedEffect * boundedRating(context.batter.traits?.speed));
  const preparation = catcherPreparation(context.defense, fielder);
  const current = groundRoute(contact, rollTime, fielder, tuning, player, preparation);
  const ordinary = groundRoute(contact, rollTime, fielder, tuning, undefined, preparation);
  // Hold the batter's speed constant when judging the defense's ordinary effort.
  const ordinaryMargin = predictedRunner - ordinary.first;
  const neutralSetup = ordinary.ball - ordinary.fielder;
  const actual = groundOdds(
    current,
    predictedRunner,
    neutralSetup,
    player?.fieldingProfile?.handling,
    tuning,
    1 + errorIncrease * quirkStrength(player ?? {}, 'shakyHands'),
  );
  const neutral = groundOdds(ordinary, tuning.ground.runnerMs, neutralSetup, 0, tuning);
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

export function resolveRangeFielding(
  quality: ContactOutcome,
  context: RangeFieldingContext,
  contactTuning: ContactTuning,
  tuning: RangeFieldingTuning,
  geometryRandom: Random,
  fieldingRandom: Random,
  physics?: {
    readonly tuning: ContactPhysicsTuning;
    readonly exitSpeed: number;
    readonly recheckExtraBase: boolean;
    readonly errorIncrease?: number;
    readonly throwRandom?: Random;
    readonly throwErrorChance?: number;
  },
): { outcome: RangeOutcome; contact: BattedBall } | undefined {
  if (!supportsRange(quality, physics?.recheckExtraBase)) return undefined;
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
  const { contact, range } = sampled;
  if (contact.kind === 'groundBall' && quality === 'groundout' && !context.firstOccupied) {
    const { ground } = tuning;
    const rollTime =
      ground.rollBaseMs +
      range * ground.rollPerDistanceMs +
      (2 * geometryRandom() - 1) * ground.rollJitterMs;
    const speedFactor = physics
      ? Math.max(
          0.75,
          Math.min(
            1.25,
            1 -
              (physics.exitSpeed - physics.tuning.referenceExitSpeed) *
                physics.tuning.groundTimePerMph,
          ),
        )
      : 1;
    return groundRace(
      contact,
      rollTime * speedFactor,
      context,
      tuning,
      fieldingRandom,
      physics?.errorIncrease,
      physics?.throwRandom,
      physics?.throwErrorChance,
    );
  }
  if (
    (contact.kind === 'lineDrive' || contact.kind === 'flyBall') &&
    range >= tuning.air.startDistance
  ) {
    const { air } = tuning;
    const opportunity =
      air.hangBaseMs +
      contact.launchAngle * air.hangPerDegreeMs +
      (2 * geometryRandom() - 1) * air.hangJitterMs;
    return airRace(
      contact,
      opportunity,
      context.defense,
      tuning,
      fieldingRandom,
      extraBaseQuality(quality),
      physics?.errorIncrease,
    );
  }
  return resolveSampledContact(quality, sampled);
}
