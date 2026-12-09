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
): T {
  const quirks = generateQuirks(
    seed,
    player.id,
    role,
    playerQuirkTuning.chance,
    [],
    playerQuirkTuning.weights,
    playerQuirkTuning.superUtilityChance,
    utilityMultiplier,
  );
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
  const subject = { ...player, quirks };
  const strength = (key: Parameters<typeof quirkStrength>[1]) => quirkStrength(subject, key);
  const finesse = strength('finesse');
  const defense = strength('defensiveSpecialist');
  const flame = strength('flamethrower');
  const twp = strength('fullTwp');
  const patient = strength('patient');
  const ratingScale = Number(ratingsEnabled);
  const delta = (base: number | undefined, effect: number) =>
    bound((base ?? 0) + ratingScale * effect);
  const traits = { ...player.traits, composure: delta(player.traits?.composure, 0.22 * patient) };
  const fieldingProfile = {
    ...player.fieldingProfile,
    handling: delta(player.fieldingProfile?.handling, 0.22 * defense),
    arm: delta(player.fieldingProfile?.arm, 0.18 * defense + 0.22 * flame),
    exchange: delta(player.fieldingProfile?.exchange, 0.22 * defense),
  };
  const battingProfile = {
    ...player.battingProfile,
    contact: delta(player.battingProfile?.contact, 0.18 * finesse - 0.12 * defense - 0.08 * twp),
    power: delta(player.battingProfile?.power, -0.25 * finesse - 0.15 * defense - 0.08 * twp),
    ...(player.battingProfile?.boxSetup && { boxSetup: player.battingProfile.boxSetup }),
  };
  if ('repertoire' in player)
    return generatedPitcher(
      { ...player, quirks, traits, fieldingProfile, battingProfile },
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
