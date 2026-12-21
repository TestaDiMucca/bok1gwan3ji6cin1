import { playerQuirkTuning } from '#data/differentiation/quirk-tuning';
import type { PlayerQuirk } from '#models/differentiation';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { generateQuirks, quirkStrength } from '#simulation/differentiation/quirks';

const bound = (value: number) => Math.max(-1, Math.min(1, value));

/** Only called at generation. Runtime grants never rewrite stored ratings. */
export function generatedQuirkEffects<T extends LeagueBatter | LeaguePitcher>(
  player: T,
  seed: number,
  role: 'batter' | 'pitcher',
  ratingsEnabled = true,
  utilityMultiplier = 1,
  assignedTwoWayOnly = false,
): T {
  let quirks = generateQuirks(
    seed,
    player.id,
    role,
    playerQuirkTuning.countWeights,
    [],
    playerQuirkTuning.weights,
    utilityMultiplier,
  );
  // Keep roster profiles on the configured two-way draw when Full TWP is selected.
  if (assignedTwoWayOnly && !player.twoWay && quirks.some(({ key }) => key === 'fullTwp')) {
    quirks = generateQuirks(
      seed,
      player.id,
      role,
      playerQuirkTuning.countWeights,
      ['fullTwp'],
      playerQuirkTuning.weights,
      utilityMultiplier,
    );
  }
  return {
    ...applyGeneratedQuirks(player, quirks, ratingsEnabled),
    quirkGeneration: {
      source: 'generated',
      seed,
      quirks,
      ...(utilityMultiplier !== 1 && { utilityMultiplier }),
    },
  };
}

export function applyGeneratedQuirks<T extends LeagueBatter | LeaguePitcher>(
  player: T,
  quirks: readonly PlayerQuirk[],
  ratingsEnabled = true,
): T {
  const naturalTalent = quirkStrength({ quirks }, 'bornNatural');
  const journeyman = quirkStrength({ quirks }, 'journeyman');
  const bullet = quirkStrength({ quirks }, 'bullet');
  const factor =
    ratingsEnabled && journeyman
      ? 1 - (0.2 + 0.2 * journeyman)
      : ratingsEnabled && naturalTalent
        ? 1 + (0.1 + 0.1 * naturalTalent)
        : 1;
  const adjusted = scaleGeneratedRatings(player, factor);
  const subject = { ...adjusted, quirks };
  const strength = (key: Parameters<typeof quirkStrength>[1]) => quirkStrength(subject, key);
  const finesse = strength('finesse');
  const defense = strength('defensiveSpecialist');
  const flame = strength('flamethrower');
  const twp = strength('fullTwp');
  const patient = strength('patient');
  const ratingScale = Number(ratingsEnabled);
  const delta = (base: number | undefined, effect: number) =>
    bound((base ?? 0) + ratingScale * effect);
  const traits = {
    ...adjusted.traits,
    speed: delta(adjusted.traits?.speed, 0.3 * bullet),
    composure: delta(adjusted.traits?.composure, 0.22 * patient),
  };
  const fieldingProfile = {
    ...adjusted.fieldingProfile,
    handling: delta(adjusted.fieldingProfile?.handling, 0.22 * defense),
    arm: delta(adjusted.fieldingProfile?.arm, 0.18 * defense + 0.22 * flame),
    exchange: delta(adjusted.fieldingProfile?.exchange, 0.22 * defense),
  };
  const battingProfile = {
    ...adjusted.battingProfile,
    contact: delta(
      adjusted.battingProfile?.contact,
      0.18 * finesse - 0.12 * defense - 0.08 * twp + 0.2 * bullet,
    ),
    power: delta(
      adjusted.battingProfile?.power,
      -0.25 * finesse - 0.15 * defense - 0.08 * twp - 0.2 * bullet,
    ),
    ...(adjusted.battingProfile?.boxSetup && { boxSetup: adjusted.battingProfile.boxSetup }),
  };
  if ('repertoire' in adjusted)
    return generatedPitcher(
      { ...adjusted, quirks, traits, fieldingProfile, battingProfile },
      strength,
      delta,
      ratingsEnabled,
    ) as T;

  return {
    ...subject,
    traits,
    fieldingProfile,
    battingProfile,
    ...(twp &&
      ratingsEnabled && {
        twoWay: {
          role: 'pitcher',
          repertoire: [
            { kind: 'fastball', velocity: 90 },
            { kind: 'changeup', velocity: 81 },
          ],
          pitchingProfile: { command: -0.15, whiff: -0.15, stamina: -0.2 },
        },
      }),
  } as T;
}

function scaleGeneratedRatings<T extends LeagueBatter | LeaguePitcher>(
  player: T,
  factor: number,
): T {
  if (factor === 1) return player;
  const scale = <Profile extends object, Key extends keyof Profile>(
    profile: Profile | undefined,
    keys: readonly Key[],
  ): Profile | undefined => {
    if (!profile) return profile;
    const adjusted = { ...profile };
    for (const key of keys) {
      const value = profile[key];
      if (typeof value === 'number')
        Object.assign(adjusted, { [key]: bound((value + 1) * factor - 1) });
    }
    return adjusted;
  };
  const pitchingProfile =
    'pitchingProfile' in player
      ? scale(player.pitchingProfile, [
          'whiff',
          'groundBallTendency',
          'command',
          'delivery',
          'stamina',
        ] as const)
      : undefined;
  const battingProfile = scale(player.battingProfile, [
    'zoneCoverage',
    'contact',
    'power',
  ] as const);
  const twoWay =
    player.twoWay?.role === 'pitcher'
      ? {
          ...player.twoWay,
          pitchingProfile: scale(player.twoWay.pitchingProfile, [
            'whiff',
            'groundBallTendency',
            'command',
            'delivery',
            'stamina',
          ] as const)!,
        }
      : player.twoWay?.role === 'batter'
        ? {
            ...player.twoWay,
            battingProfile: scale(player.twoWay.battingProfile, ['contact', 'power'] as const)!,
          }
        : player.twoWay;
  return {
    ...player,
    traits: scale(player.traits, [
      'strength',
      'speed',
      'reads',
      'riskAppetite',
      'composure',
    ] as const),
    fieldingProfile: scale(player.fieldingProfile, ['handling', 'arm', 'exchange'] as const),
    ...(battingProfile && { battingProfile }),
    ...(pitchingProfile && { pitchingProfile }),
    twoWay,
  } as T;
}

function generatedPitcher(
  player: LeaguePitcher,
  strength: (key: Parameters<typeof quirkStrength>[1]) => number,
  delta: (base: number | undefined, effect: number) => number,
  ratingsEnabled: boolean,
): LeaguePitcher {
  const kb = strength('kbSpecialist');
  const flame = strength('flamethrower');
  const twp = strength('fullTwp');
  const repertoire =
    kb && ratingsEnabled
      ? ([
          { kind: 'knuckleball' as const, velocity: 68 + 8 * kb },
          { kind: 'fastball' as const, velocity: 87 },
        ] as const)
      : player.repertoire.map((pitch) =>
          pitch.kind === 'fastball'
            ? {
                ...pitch,
                velocity: Math.min(101, pitch.velocity + Number(ratingsEnabled) * 3 * flame),
              }
            : pitch,
        );
  const [first, ...rest] = repertoire;
  return {
    ...player,
    pitchingProfile: {
      ...player.pitchingProfile,
      command: delta(player.pitchingProfile?.command, 0.16 * strength('finesse') - 0.08 * twp),
      whiff: delta(player.pitchingProfile?.whiff, -0.08 * twp),
      stamina: delta(player.pitchingProfile?.stamina, 0.2 * strength('workhorse')),
    },
    repertoire: [first, ...rest],
    ...(twp &&
      ratingsEnabled && {
        twoWay: {
          role: 'batter',
          position: '1B',
          bats: 'right',
          penaltyScale: 1,
          battingProfile: { contact: -0.15, power: -0.15 },
        },
      }),
  };
}
