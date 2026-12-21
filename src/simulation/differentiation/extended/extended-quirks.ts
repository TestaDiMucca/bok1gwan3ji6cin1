import { indifferentStrength } from '#simulation/differentiation/doldrums';
import type { DoldrumsTuning } from '#data/differentiation/doldrums-tuning';
import { randomFor } from '#helpers/generation/selection';
import type { ExhibitionTeam, LineupPlayer, Player } from '#models/exhibition';
import type { PitchRepertoire } from '#models/player-profile';
import { quirkStrength } from '#simulation/differentiation/quirks';
import type { NewQuirkTuning } from '#data/differentiation/new-quirk-tuning';

export function fieldingQuirks<T extends Player>(
  player: T,
  tuning?: NewQuirkTuning,
  doldrums?: DoldrumsTuning,
  inning = 1,
  quirks = true,
): T {
  if (!tuning) return player;
  const indifferent = indifferentStrength(player, doldrums, inning);
  const lazy = quirks ? quirkStrength(player, 'lazyGlove') : 0;
  const star =
    (quirks ? quirkStrength(player, 'starGlove') : 0) *
    Math.max(0, Math.min(1, ((player.traits?.reads ?? 0) + 1) / 2));
  if (!lazy && !star && !indifferent) return player;
  const shift = (value: number | undefined, delta: number) =>
    Math.max(-1, Math.min(1, (value ?? 0) + delta));
  return {
    ...player,
    traits: {
      ...player.traits,
      speed: shift(
        player.traits?.speed,
        -tuning.lazySpeed * lazy - (doldrums?.speed ?? 0) * indifferent,
      ),
      reads: shift(player.traits?.reads, tuning.starRange * star),
    },
    fieldingErrorScale:
      (1 + tuning.lazyError * lazy) *
      (1 + (doldrums?.fieldingError ?? 0) * indifferent) *
      (1 - tuning.starError * star),
  };
}

export interface ExtendedQuirkTuning {
  readonly momentum?: import('#simulation/differentiation/momentum').MomentumTuning;
  readonly homesick?: boolean;
  readonly superUtilityFieldingPenalty: number;
  readonly velocityBoost: number;
  readonly velocityCap: number;
  readonly finesseVelocity: number;
  readonly finesseWeakContact: number;
  readonly finesseExitSpeed: number;
  readonly hermitMatchup: number;
  readonly heroBoost: number;
  readonly coachChance: number;
  readonly coachMagnitude: number;
  readonly partyInjuryChance: number;
  readonly errorIncrease: number;
  readonly throwErrorChance: number;
}

export function extendedVelocity(
  pitches: PitchRepertoire,
  pitcher: Player,
  tuning: ExtendedQuirkTuning,
): PitchRepertoire {
  const flame = quirkStrength(pitcher, 'flamethrower');
  const finesse = quirkStrength(pitcher, 'finesse');
  const [first, ...rest] = pitches.map((pitch) => ({
    ...pitch,
    velocity:
      (flame
        ? Math.min(tuning.velocityCap, pitch.velocity + tuning.velocityBoost * flame)
        : pitch.velocity) - (finesse ? tuning.finesseVelocity : 0),
  }));
  return [first, ...rest];
}

export function extendedBatter(
  player: LineupPlayer,
  againstStarter: boolean,
  postseason: boolean,
  tuning: ExtendedQuirkTuning,
  newQuirks?: NewQuirkTuning,
): LineupPlayer {
  const hermit =
    quirkStrength(player, 'videoRoomHermit') * tuning.hermitMatchup * (againstStarter ? 1 : -1);
  const hero = quirkStrength(player, 'postseasonHero') * tuning.heroBoost * (postseason ? 3 : 1);
  const goBig = newQuirks && player.position !== 'P' ? quirkStrength(player, 'goBig') : 0;
  const shift = (value: number | undefined, delta = 0) =>
    Math.max(-1, Math.min(1, (value ?? 0) + hermit + hero + delta));
  const heroShift = (value: number | undefined) => Math.max(-1, Math.min(1, (value ?? 0) + hero));
  if (!hermit && !hero && !goBig) return player;
  return {
    ...player,
    traits: {
      ...player.traits,
      speed: heroShift(player.traits?.speed),
      reads: heroShift(player.traits?.reads),
    },
    fieldingProfile: {
      ...player.fieldingProfile,
      handling: heroShift(player.fieldingProfile?.handling),
      arm: heroShift(player.fieldingProfile?.arm),
    },
    battingProfile: {
      ...player.battingProfile,
      contact: shift(player.battingProfile?.contact, -goBig * (newQuirks?.goBigContact ?? 0)),
      power: shift(player.battingProfile?.power, goBig * (newQuirks?.goBigPower ?? 0)),
    },
  };
}

export function heroFielding<T extends Player>(
  player: T,
  postseason: boolean,
  tuning: ExtendedQuirkTuning,
): T {
  const bonus = quirkStrength(player, 'postseasonHero') * tuning.heroBoost * (postseason ? 3 : 1);
  if (!bonus) return player;
  const boost = (value: number | undefined) => Math.min(1, (value ?? 0) + bonus);
  return {
    ...player,
    traits: {
      ...player.traits,
      speed: boost(player.traits?.speed),
      reads: boost(player.traits?.reads),
    },
    fieldingProfile: {
      ...player.fieldingProfile,
      handling: boost(player.fieldingProfile?.handling),
      arm: boost(player.fieldingProfile?.arm),
    },
  };
}

/** One deterministic pregame opportunity per target. Only an active teammate can inspire. */
export function coachModifier(
  player: Player,
  team: ExhibitionTeam,
  seed: number,
  tuning: ExtendedQuirkTuning,
) {
  const coaches = [...team.lineup, team.startingPitcher].filter(
    (other) => other.id !== player.id && quirkStrength(other, 'lockerRoomCoach') > 0,
  );
  const strength = Math.max(0, ...coaches.map((coach) => quirkStrength(coach, 'lockerRoomCoach')));
  if (!strength) return undefined;
  const random = randomFor(seed, `${team.id}/${player.id}/locker-coach-v1`);
  if (random() >= tuning.coachChance * strength) return undefined;
  return {
    kind: random() < 0.5 ? ('hot' as const) : ('awareness' as const),
    magnitude: tuning.coachMagnitude * strength,
    remainingInnings: 3 + Math.floor(random() * 4),
  };
}

export function partyInjury(
  seed: number,
  player: Player,
  won: boolean,
  alreadyInjured: boolean,
  tuning: ExtendedQuirkTuning,
  injuryGames: readonly [number, number],
): number | undefined {
  if (!won || alreadyInjured) return undefined;
  const strength = quirkStrength(player, 'lifeOfParty');
  const random = randomFor(seed, `${player.id}/party-injury-v1`);
  if (!strength || random() >= tuning.partyInjuryChance * strength) return undefined;
  return injuryGames[0] + Math.floor(random() * (injuryGames[1] - injuryGames[0] + 1));
}

export function heroPitcher<
  T extends Player & { readonly pitchingProfile?: import('#models/player-profile').PitcherProfile },
>(player: T, postseason: boolean, tuning: ExtendedQuirkTuning): T {
  const boost = quirkStrength(player, 'postseasonHero') * tuning.heroBoost * (postseason ? 3 : 1);
  if (!boost) return player;
  const shift = (value: number | undefined) => Math.max(-1, Math.min(1, (value ?? 0) + boost));
  return {
    ...player,
    pitchingProfile: {
      ...player.pitchingProfile,
      command: shift(player.pitchingProfile?.command),
      whiff: shift(player.pitchingProfile?.whiff),
    },
  };
}

export function superUtilityFielder<T extends Player>(player: T, tuning: ExtendedQuirkTuning): T {
  const penalty = player.superUtilityActive
    ? quirkStrength(player, 'superUtility') * tuning.superUtilityFieldingPenalty
    : 0;
  if (!penalty) return player;
  const reduce = (value: number | undefined) => Math.max(-1, (value ?? 0) - penalty);
  return {
    ...player,
    traits: {
      ...player.traits,
      reads: reduce(player.traits?.reads),
      speed: reduce(player.traits?.speed),
    },
    fieldingProfile: {
      ...player.fieldingProfile,
      handling: reduce(player.fieldingProfile?.handling),
      arm: reduce(player.fieldingProfile?.arm),
      exchange: reduce(player.fieldingProfile?.exchange),
    },
  };
}
