import type { PlayerOrigin } from '#models/birthplace';
import { interestPool, interestCountWeights } from '#data/generation/interests';
import { sampleInterests } from '#helpers/generation/weighted-pool';
import { generatedQuirkEffects } from './quirk-generation.ts';
import { clubStyles, rosterGeneration } from '#data/generation/league-defaults';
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
import type { LeagueClass } from '#models/league/classification';
import type { LeagueEcosystem } from '#models/league/ecosystem';
import type {
  BatterProfile,
  FieldingProfile,
  PitcherProfile,
  PitchOffering,
  PitchRepertoire,
  PlayerTraits,
} from '#models/player-profile';
import { rosterPlayerName } from './localized-player-names.ts';

const leftThrowingPositions = new Set<Position>(rosterGeneration.leftThrowingPositions);

interface RosterOptions {
  readonly teamId: string;
  readonly seed: number;
  readonly style: ClubStyle;
  readonly names?: PersonalNamePools;
  readonly quirkRatings?: boolean;
  readonly originFor?: (id: string) => PlayerOrigin | undefined;
  readonly battingHands?: BattingHandDistribution;
  readonly classification?: LeagueClass;
  readonly ecosystem?: LeagueEcosystem;
}

interface BattingHandDistribution {
  readonly leftChance: number;
  readonly switchChance: number;
}

function twoWayChanceFor(classification?: LeagueClass) {
  return classification === 'moon'
    ? playerGeneration.moonTwoWayChance
    : playerGeneration.twoWayChance;
}

export function generateRoster({
  teamId,
  seed,
  style,
  names,
  quirkRatings = true,
  originFor,
  classification,
  ecosystem,
}: RosterOptions) {
  const twoWayChance = twoWayChanceFor(classification);
  const emphasis = clubStyles[style];
  const battingHands = teamBattingHands(seed, teamId);
  const leftStarter = randomInteger(randomFor(seed, `${teamId}/rotation`), 0, 4);
  const dedicatedDh =
    randomFor(seed, `${teamId}/dedicated-dh`)() >= rosterGeneration.noDedicatedDhChance;
  const lineupPositions = dedicatedDh
    ? rosterGeneration.lineupPositions
    : rosterGeneration.lineupPositions.map((position) =>
        position === 'DH'
          ? rosterGeneration.fieldPositions[
              randomInteger(
                randomFor(seed, `${teamId}/no-dh-position`),
                0,
                rosterGeneration.fieldPositions.length - 1,
              )
            ]
          : position,
      );
  const lineup = lineupPositions.map((position, slot) =>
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
        1,
        undefined,
        battingHands,
        twoWayChance,
        ecosystem,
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
      twoWayChance,
      ecosystem,
    ),
  );
  return {
    lineup,
    rotation,
    ...generateReserves({
      teamId,
      seed,
      style,
      names,
      quirkRatings,
      originFor,
      battingHands,
      classification,
      ecosystem,
    }),
  };
}

export function generateReserves({
  teamId,
  seed,
  style,
  names,
  quirkRatings = true,
  originFor,
  battingHands = teamBattingHands(seed, teamId),
  classification,
  ecosystem,
}: RosterOptions) {
  const twoWayChance = twoWayChanceFor(classification);
  const emphasis = clubStyles[style];
  const bench = rosterGeneration.benchAssignments[style].map(
    ([position, ...secondaryPositions], index): LeagueBatter => {
      const player = batter(
        `${teamId}-b${rosterGeneration.lineupPositions.length + index + 1}`,
        position,
        seed,
        names,
        emphasis.batting,
        quirkRatings,
        originFor,
        playerGeneration.benchUtilityMultiplier,
        undefined,
        battingHands,
        twoWayChance,
        ecosystem,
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
    },
  );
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
      twoWayChance,
      ecosystem,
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
  ecosystem,
  locale,
}: {
  id: string;
  seed: number;
  role: 'pitcher' | 'batter';
  position?: Position;
  originFor?: (id: string) => PlayerOrigin | undefined;
  secondaryTrainingKey?: string;
  utilityMultiplier?: number;
  ecosystem?: LeagueEcosystem;
  locale?: string;
}) {
  if (role === 'pitcher')
    return pitcher(id, seed, undefined, {}, false, true, originFor, undefined, ecosystem, locale);
  const assignment = randomFor(seed, `${id}/draft-position`);
  const preferred =
    position ??
    (assignment() < 0.12
      ? 'DH'
      : rosterGeneration.fieldPositions[
          randomInteger(assignment, 0, rosterGeneration.fieldPositions.length - 1)
        ]);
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
      undefined,
      undefined,
      ecosystem,
      locale,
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
  battingHands: BattingHandDistribution = {
    leftChance: rosterGeneration.handedness.leftBatterChance,
    switchChance: rosterGeneration.handedness.switchHitterChance,
  },
  twoWayChance?: number,
  ecosystem?: LeagueEcosystem,
  locale?: string,
): LeagueBatter {
  const origin = originFor?.(id);
  const random = randomFor(seed, id);
  const battingHand = random();
  const { traits, fieldingProfile } = playerAbilities(seed, id, position === 'C');
  const age = playerAge(seed, id);
  const gender = generatedGender(seed, id, ecosystem);
  const name = rosterPlayerName(
    random,
    names,
    origin?.locale ?? locale,
    Boolean(origin),
    gender === 'F' ? 'female' : 'male',
  );
  const leftHanded = leftThrowingPositions.has(position) && random() < 0.27;
  const trainedPositions =
    position === 'DH'
      ? generateDhTraining(trainingKey, age, leftHanded ? 'left' : 'right')
      : undefined;
  return generatedQuirkEffects(
    {
      id,
      gender,
      ...name,
      ...origin,
      position,
      age,
      interests: sampleInterests(
        interestPool,
        interestCountWeights,
        randomFor(seed, `${id}/interests`),
      ),
      bats: battingSide(battingHand, battingHands),
      throws: leftHanded ? 'left' : 'right',
      ...(trainedPositions && { trainedPositions, secondaryPositions: trainedPositions }),
      traits,
      fieldingProfile,
      ...twoWayPitching(seed, id, twoWayChance),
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
    twoWayChance !== undefined,
  );
}

function generatedGender(seed: number, id: string, ecosystem?: LeagueEcosystem): 'M' | 'F' {
  if (ecosystem === 'women') return 'F';
  if (ecosystem === 'open') {
    const slot = /^(.*-[bp])(\d+)$/.exec(id);
    if (slot) {
      const index = Number(slot[2]) - 1;
      const first = randomFor(seed, `${slot[1]}/gender/${Math.floor(index / 2)}`)() < 0.5;
      return first === (index % 2 === 0) ? 'F' : 'M';
    }
    return randomFor(seed, `${id}/gender`)() < 0.5 ? 'F' : 'M';
  }
  return 'M';
}

function teamBattingHands(seed: number, teamId: string): BattingHandDistribution {
  const { leftBatterChance, switchHitterChance, teamVariation } = rosterGeneration.handedness;
  const variation = (randomFor(seed, `${teamId}/batting-handedness`)() * 2 - 1) * teamVariation;
  return {
    leftChance: Math.max(0, Math.min(1 - switchHitterChance, leftBatterChance + variation)),
    switchChance: switchHitterChance,
  };
}

function battingSide(draw: number, hands: BattingHandDistribution): LeagueBatter['bats'] {
  if (draw < hands.switchChance) return 'switch';
  return draw < hands.switchChance + hands.leftChance ? 'left' : 'right';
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
  twoWayChance?: number,
  ecosystem?: LeagueEcosystem,
  locale?: string,
): LeaguePitcher {
  const origin = originFor?.(id);
  const random = randomFor(seed, id);
  const leftHanded = random() < 0.12 || forceLeft;
  const timing = randomFor(seed, `${id}/timing`);
  const twoWay = twoWayBatting(seed, id, leftHanded, twoWayChance);
  const gender = generatedGender(seed, id, ecosystem);
  return generatedQuirkEffects(
    {
      id,
      gender,
      ...rosterPlayerName(
        random,
        names,
        origin?.locale ?? locale,
        Boolean(origin),
        gender === 'F' ? 'female' : 'male',
      ),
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
      repertoire: generateRepertoire(random, randomFor(seed, `${id}/pitch-variety`)),
    },
    seed,
    'pitcher',
    quirkRatings,
    1,
    twoWayChance !== undefined,
  );
}

function twoWayPitching(
  seed: number,
  id: string,
  chance: number = playerGeneration.twoWayChance,
): Pick<LeagueBatter, 'twoWay'> {
  const random = randomFor(seed, `${id}/two-way-pitching`);
  if (random() >= chance) return {};
  const [first, ...rest] = generateRepertoire(
    random,
    randomFor(seed, `${id}/two-way-pitch-variety`),
  );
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
  chance: number = playerGeneration.twoWayChance,
): Pick<LeaguePitcher, 'twoWay'> {
  const random = randomFor(seed, `${id}/two-way-batting`);
  if (random() >= chance) return {};
  const positions = leftHanded
    ? (['1B', 'LF', 'CF', 'RF'] as const)
    : rosterGeneration.fieldPositions;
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

export function generateRepertoire(random: Random, variety?: Random): PitchRepertoire {
  const fastball = randomInteger(random, 89, 97);
  const alternates: PitchOffering[] = sampleDistinct(
    rosterGeneration.secondaryPitches,
    2,
    random,
  ).map((kind) => {
    const speed = {
      slider: () => Math.max(82, Math.min(89, fastball - randomInteger(random, 5, 10))),
      curveball: () => Math.max(74, Math.min(82, fastball - randomInteger(random, 10, 15))),
      changeup: () => fastball - randomInteger(random, 6, 11),
    };
    return { kind, velocity: speed[kind]() };
  });
  if (variety) {
    let draw = variety();
    for (const { kind, chance, gap } of rosterGeneration.pitchVariety) {
      if (draw < chance) {
        const slot = randomInteger(variety, 0, alternates.length - 1);
        alternates[slot] = { kind, velocity: fastball - randomInteger(variety, gap[0], gap[1]) };
        break;
      }
      draw -= chance;
    }
  }
  return [{ kind: 'fastball', velocity: fastball }, ...alternates];
}
