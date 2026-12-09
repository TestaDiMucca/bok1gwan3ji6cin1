import type { PlayerOrigin } from '#models/birthplace';
import { interestPool, interestCountWeights } from '#data/generation/interests';
import { sampleInterests } from '#helpers/generation/weighted-pool';
import { generatedQuirkEffects } from './quirk-generation.ts';
import { clubStyles } from '#data/generation/league-defaults';
import {
  generateDhTraining,
  generateUtilityPositions,
  generateSecondaryPositions,
} from '#data/generation/secondary-positions';
import { playerGeneration } from '#data/generation/player-tuning';
import type { PersonalNamePools } from '#helpers/generation/names';
import { randomFor, randomInteger, sampleDistinct } from '#helpers/generation/selection';
import type { Random } from '#helpers/random';
import type { Position } from '#models/exhibition';
import type { ClubStyle, LeagueBatter, LeaguePitcher } from '#models/league/league';
import type {
  BatterProfile,
  FieldingProfile,
  PitcherProfile,
  PitchRepertoire,
  PlayerTraits,
} from '#models/player-profile';
import { rosterPlayerName } from './localized-player-names.ts';

const positions: readonly Position[] = ['CF', 'SS', 'RF', '1B', 'DH', 'LF', '3B', '2B', 'C'];
const leftThrowingPositions = new Set<Position>(['1B', 'LF', 'CF', 'RF', 'DH']);
const secondaryPitches = ['slider', 'curveball', 'changeup'] as const;
const fieldPositions = ['CF', 'SS', 'RF', '1B', 'LF', '3B', '2B', 'C'] as const;

interface RosterOptions {
  readonly teamId: string;
  readonly seed: number;
  readonly style: ClubStyle;
  readonly names?: PersonalNamePools;
  readonly quirkRatings?: boolean;
  readonly originFor?: (id: string) => PlayerOrigin | undefined;
}

export function generateRoster({
  teamId,
  seed,
  style,
  names,
  quirkRatings = true,
  originFor,
}: RosterOptions) {
  const emphasis = clubStyles[style];
  const leftStarter = randomInteger(randomFor(seed, `${teamId}/rotation`), 0, 4);
  const lineup = positions.map((position, slot) =>
    withSecondaryPositions(
      batter(
        `${teamId}-b${slot + 1}`,
        position,
        seed,
        names,
        {
          contact: (emphasis.batting.contact ?? 0) + (slot < 2 ? 0.14 : 0),
          power: (emphasis.batting.power ?? 0) + (slot >= 2 && slot <= 4 ? 0.18 : 0),
        },
        quirkRatings,
        originFor,
      ),
      seed,
    ),
  );
  const rotation = Array.from({ length: 5 }, (_, slot) =>
    pitcher(
      `${teamId}-p${slot + 1}`,
      seed,
      names,
      { ...emphasis.pitching, whiff: (emphasis.pitching.whiff ?? 0) + (slot === 0 ? 0.13 : 0) },
      slot === leftStarter,
      quirkRatings,
      originFor,
    ),
  );
  return {
    lineup,
    rotation,
    ...generateReserves({ teamId, seed, style, names, quirkRatings, originFor }),
  };
}

const benchAssignments = [
  ['C'],
  ['SS', '2B', '3B'],
  ['CF', 'LF', 'RF'],
  ['1B', '3B', 'LF'],
] as const;

export function generateReserves({
  teamId,
  seed,
  style,
  names,
  quirkRatings = true,
  originFor,
}: RosterOptions) {
  const emphasis = clubStyles[style];
  const bench = benchAssignments.map(([position, ...secondaryPositions], index): LeagueBatter => {
    const player = batter(
      `${teamId}-b${positions.length + index + 1}`,
      position,
      seed,
      names,
      emphasis.batting,
      quirkRatings,
      originFor,
      playerGeneration.benchUtilityMultiplier,
    );
    const throws = secondaryPositions.every((assignment) => leftThrowingPositions.has(assignment))
      ? player.throws
      : 'right';
    const catcherTraining =
      position === 'C' ? generateSecondaryPositions(player.id, position, throws) : [];
    const utility = generateUtilityPositions(
      player.id,
      seed,
      position,
      throws,
      playerGeneration.benchUtilityMultiplier,
    );
    return {
      ...player,
      throws,
      secondaryPositions: [...new Set([...secondaryPositions, ...catcherTraining, ...utility])],
    };
  });
  const leftReliever = randomInteger(randomFor(seed, `${teamId}/bullpen`), 0, 6);
  const bullpen = Array.from({ length: 7 }, (_, index) =>
    pitcher(
      `${teamId}-p${index + 6}`,
      seed,
      names,
      emphasis.pitching,
      index === leftReliever,
      quirkRatings,
      originFor,
    ),
  );
  return { bench, bullpen };
}

export function generateDraftPlayer({
  id,
  seed,
  role,
  position,
  originFor,
  secondaryTrainingKey,
  utilityMultiplier = 1,
}: {
  id: string;
  seed: number;
  role: 'pitcher' | 'batter';
  position?: Position;
  originFor?: (id: string) => PlayerOrigin | undefined;
  secondaryTrainingKey?: string;
  utilityMultiplier?: number;
}) {
  if (role === 'pitcher') return pitcher(id, seed, undefined, {}, false, true, originFor);
  const assignment = randomFor(seed, `${id}/draft-position`);
  const preferred =
    position ??
    (assignment() < 0.12
      ? 'DH'
      : fieldPositions[randomInteger(assignment, 0, fieldPositions.length - 1)]);
  return withSecondaryPositions(
    batter(
      id,
      preferred,
      seed,
      undefined,
      {},
      true,
      originFor,
      utilityMultiplier,
      secondaryTrainingKey,
    ),
    seed,
    secondaryTrainingKey,
    utilityMultiplier,
  );
}

function withSecondaryPositions(
  player: LeagueBatter,
  seed: number,
  trainingKey = player.id,
  multiplier = 1,
): LeagueBatter {
  const secondary =
    player.position === 'DH'
      ? (player.secondaryPositions ?? [])
      : generateSecondaryPositions(trainingKey, player.position, player.throws);
  const utility = generateUtilityPositions(
    trainingKey,
    seed,
    player.position,
    player.throws,
    multiplier,
  );
  const positions = [...new Set([...secondary, ...utility])];
  if (player.position === 'DH' && utility.length)
    return {
      ...player,
      trainedPositions: positions.filter(
        (position): position is Exclude<Position, 'DH'> => position !== 'DH',
      ),
      secondaryPositions: positions,
    };
  return positions.length ? { ...player, secondaryPositions: positions } : player;
}

function batter(
  id: string,
  position: Position,
  seed: number,
  names: PersonalNamePools | undefined,
  ratings: BatterProfile,
  quirkRatings = true,
  originFor?: (id: string) => PlayerOrigin | undefined,
  utilityMultiplier = 1,
  trainingKey = id,
): LeagueBatter {
  const origin = originFor?.(id);
  const random = randomFor(seed, id);
  const battingHand = random();
  const { traits, fieldingProfile } = playerAbilities(seed, id, position === 'C');
  const age = playerAge(seed, id);
  const name = rosterPlayerName(random, names, origin?.locale, Boolean(origin));
  const leftHanded = leftThrowingPositions.has(position) && random() < 0.27;
  const trainedPositions =
    position === 'DH'
      ? generateDhTraining(trainingKey, age, leftHanded ? 'left' : 'right')
      : undefined;
  return generatedQuirkEffects(
    {
      id,
      ...name,
      ...origin,
      position,
      age,
      interests: sampleInterests(
        interestPool,
        interestCountWeights,
        randomFor(seed, `${id}/interests`),
      ),
      bats: battingHand < 0.08 ? 'switch' : battingHand < 0.38 ? 'left' : 'right',
      throws: leftHanded ? 'left' : 'right',
      ...(trainedPositions && { trainedPositions, secondaryPositions: trainedPositions }),
      traits,
      fieldingProfile,
      ...twoWayPitching(seed, id),
      battingProfile: {
        contact: drawRating(random, ratings.contact ?? 0),
        zoneCoverage: independentRating(seed, id, 'zone-coverage'),
        power: drawRating(random, (ratings.power ?? 0) + 0.15 * traits.strength),
        boxSetup: drawPace(randomFor(seed, `${id}/timing`), 0.25),
      },
    },
    seed,
    'batter',
    quirkRatings,
    utilityMultiplier,
  );
}

function playerAge(seed: number, id: string): number {
  const draw = randomFor(seed, `${id}/age`);
  return Math.round(19 + (21 * (draw() + draw())) / 2);
}

function pitcher(
  id: string,
  seed: number,
  names: PersonalNamePools | undefined,
  ratings: PitcherProfile,
  forceLeft: boolean,
  quirkRatings = true,
  originFor?: (id: string) => PlayerOrigin | undefined,
): LeaguePitcher {
  const origin = originFor?.(id);
  const random = randomFor(seed, id);
  const leftHanded = random() < 0.12 || forceLeft;
  const timing = randomFor(seed, `${id}/timing`);
  const twoWay = twoWayBatting(seed, id, leftHanded);
  return generatedQuirkEffects(
    {
      id,
      ...rosterPlayerName(random, names, origin?.locale, Boolean(origin)),
      ...origin,
      age: playerAge(seed, id),
      interests: sampleInterests(
        interestPool,
        interestCountWeights,
        randomFor(seed, `${id}/interests`),
      ),
      throws: leftHanded ? 'left' : 'right',
      ...playerAbilities(seed, id, false),
      ...twoWay,
      ...(twoWay.twoWay?.role === 'batter' && {
        bats: twoWay.twoWay.bats,
        battingProfile: twoWay.twoWay.battingProfile,
      }),
      pitchingProfile: {
        whiff: drawRating(random, ratings.whiff ?? 0),
        groundBallTendency: drawRating(random, ratings.groundBallTendency ?? 0),
        command: independentRating(seed, id, 'command'),
        delivery: independentRating(seed, id, 'delivery'),
        stamina: independentRating(seed, id, 'stamina'),
        pitchPace: drawPace(timing, 1),
        stretchPace: drawPace(timing, 0.2),
      },
      repertoire: generateRepertoire(random),
    },
    seed,
    'pitcher',
    quirkRatings,
  );
}

function twoWayPitching(seed: number, id: string): Pick<LeagueBatter, 'twoWay'> {
  const random = randomFor(seed, `${id}/two-way-pitching`);
  if (random() >= playerGeneration.twoWayChance) return {};
  const [first, ...rest] = generateRepertoire(random);
  const weaker = (pitch: typeof first) => ({ ...pitch, velocity: pitch.velocity - 5 });
  const repertoire: PitchRepertoire = [weaker(first), ...rest.map(weaker)];
  return {
    twoWay: {
      role: 'pitcher',
      repertoire,
      pitchingProfile: {
        command: drawRating(random, -0.35),
        whiff: drawRating(random, -0.35),
        groundBallTendency: drawRating(random, 0),
        delivery: drawRating(random, -0.2),
        stamina: drawRating(random, -0.3),
      },
    },
  };
}

function twoWayBatting(
  seed: number,
  id: string,
  leftHanded: boolean,
): Pick<LeaguePitcher, 'twoWay'> {
  const random = randomFor(seed, `${id}/two-way-batting`);
  if (random() >= playerGeneration.twoWayChance) return {};
  const positions = leftHanded ? (['1B', 'LF', 'CF', 'RF'] as const) : fieldPositions;
  const position =
    random() < playerGeneration.twoWayDhChance
      ? 'DH'
      : positions[randomInteger(random, 0, positions.length - 1)];
  return {
    twoWay: {
      role: 'batter',
      position,
      bats: leftHanded ? 'left' : 'right',
      penaltyScale: playerGeneration.twoWayPenaltyScale,
      battingProfile: { contact: drawRating(random, -0.25), power: drawRating(random, -0.25) },
    },
  };
}

export function generatePlayerTraits(seed: number, id: string): Required<PlayerTraits> {
  const bonus =
    randomFor(seed, `${id}/elevated-traits`)() < playerGeneration.elevatedTraitsChance
      ? playerGeneration.elevatedTraitsBonus
      : 0;
  const elevated = (value: number) => Math.min(1, Math.round((value + bonus) * 100) / 100);
  return {
    strength: elevated(independentRating(seed, id, 'strength')),
    speed: elevated(independentRating(seed, id, 'speed')),
    reads: elevated(independentRating(seed, id, 'reads')),
    riskAppetite: independentRating(seed, id, 'risk-appetite'),
    composure: independentRating(seed, id, 'composure'),
  };
}

function playerAbilities(seed: number, id: string, catcher: boolean) {
  const traits = generatePlayerTraits(seed, id);
  const fieldingProfile: FieldingProfile = {
    handling: independentRating(seed, id, 'handling'),
    arm: drawRating(randomFor(seed, `${id}/ratings/arm`), 0.15 * traits.strength),
    ...(catcher ? { exchange: independentRating(seed, id, 'exchange') } : {}),
  };
  return { traits, fieldingProfile };
}

function independentRating(seed: number, id: string, rating: string) {
  return drawRating(randomFor(seed, `${id}/ratings/${rating}`), 0);
}

function drawPace(random: Random, range: number): number {
  return Math.round((1 + range * random()) * 100) / 100;
}

function drawRating(random: Random, center: number): number {
  const rating = center + (random() + random() - 1) * 0.65;
  return Math.round(Math.max(-0.8, Math.min(0.8, rating)) * 100) / 100;
}

export function generateRepertoire(random: Random): PitchRepertoire {
  const fastball = randomInteger(random, 89, 97);
  const alternates = sampleDistinct(secondaryPitches, 2, random).map((kind) => {
    const speed = {
      slider: () => Math.max(82, Math.min(89, fastball - randomInteger(random, 5, 10))),
      curveball: () => Math.max(74, Math.min(82, fastball - randomInteger(random, 10, 15))),
      changeup: () => fastball - randomInteger(random, 6, 11),
    };
    return { kind, velocity: speed[kind]() };
  });
  return [{ kind: 'fastball', velocity: fastball }, ...alternates];
}
