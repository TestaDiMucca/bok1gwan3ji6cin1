import {
  coachModifier,
  extendedBatter,
  extendedVelocity,
  heroPitcher,
  heroFielding,
  superUtilityFielder,
  type ExtendedQuirkTuning,
} from '#simulation/differentiation/extended/extended-quirks';
import type { ExhibitionFixture, ExhibitionTeam, Player } from '#models/exhibition';
import type { PitchRepertoire } from '#models/player-profile';
import type { GameState } from '#simulation/rules/game-flow';
import type { BatterTuning, PitchingTuning } from '#simulation/models/tuning';
import {
  batterDecisionTuning,
  modifierEffect,
  pitcherDecisionTuning,
  runtimeBatter,
  runtimePitcher,
} from './runtime.ts';
import { quirkStrength } from './quirks.ts';

export function pitchContext(
  fixture: ExhibitionFixture,
  defense: ExhibitionTeam,
  state: GameState,
  extended?: ExtendedQuirkTuning,
  opening?: ExhibitionFixture,
) {
  const switches = fixture.differentiation;
  const policy = fixture.differentiationPolicy;
  const offense = fixture[state.batting];
  const original = offense.lineup[state.nextBatter[state.batting]];
  const enabled = Boolean(switches && policy);
  const clock = state.inning + Number(state.batting === 'home') / 2;
  const augment = <T extends Player>(player: T, club: ExhibitionTeam): T =>
    coachedPlayer(player, club, fixture, opening, extended);
  const strip = <T extends Player>(player: T): T => ({
    ...player,
    quirks: switches?.quirks ? player.quirks : undefined,
    pepTalk: switches?.modifiers && switches.quirks ? player.pepTalk : undefined,
    modifiers: switches?.modifiers ? player.modifiers : undefined,
  });
  const team = (club: ExhibitionTeam): ExhibitionTeam => ({
    ...club,
    modifiers: switches?.modifiers ? club.modifiers : undefined,
  });
  const batter = enabled
    ? runtimeBatter(
        strip(augment(original, offense)),
        team(offense),
        clock,
        Boolean(state.bases[1] || state.bases[2]),
        policy!,
      )
    : original;
  const basePitcher = enabled
    ? runtimePitcher(
        strip(augment(defense.startingPitcher, defense)),
        team(defense),
        clock,
        policy!,
        Boolean(state.bases[1] || state.bases[2]),
      )
    : defense.startingPitcher;
  const pitcher =
    extended && switches?.quirks
      ? heroFielding(
          heroPitcher(basePitcher, fixture.competitionPhase === 'postseason', extended),
          fixture.competitionPhase === 'postseason',
          extended,
        )
      : basePitcher;
  const lineup = enabled
    ? offense.lineup.map((player) =>
        runtimeBatter(
          strip(augment(player, offense)),
          team(offense),
          clock,
          Boolean(state.bases[1] || state.bases[2]),
          policy!,
        ),
      )
    : offense.lineup;
  const activeBatter = applyExtendedBatter(batter, defense, state, fixture, opening, extended);
  return {
    offense: { ...offense, lineup: heroLineup(lineup, fixture, extended) },
    defense: {
      ...defense,
      lineup: utilityDefense(
        heroLineup(fieldersForContext(defense, enabled, switches?.quirks), fixture, extended),
        fixture,
        extended,
      ),
      startingPitcher: pitcher,
    },
    batter: activeBatter,
    pitcher,
    velocity: enabled ? modifierEffect(pitcher, team(defense), clock, policy!).form * 8 : 0,
    buntScale: 1 + (switches?.quirks ? quirkStrength(batter, 'finesse') : 0),
    batting: (tuning: BatterTuning) =>
      enabled ? batterDecisionTuning(batter, team(offense), clock, tuning, policy!) : tuning,
    pitching: (tuning: PitchingTuning) =>
      enabled ? pitcherDecisionTuning(pitcher, team(defense), clock, tuning, policy!) : tuning,
    repertoire: (pitches: PitchRepertoire): PitchRepertoire =>
      extendedRepertoire(pitches, pitcher, Boolean(switches?.quirks), extended),
  };
}

function utilityDefense<T extends Player>(
  lineup: readonly T[],
  fixture: ExhibitionFixture,
  tuning?: ExtendedQuirkTuning,
): readonly T[] {
  if (!tuning || !fixture.differentiation?.quirks) return lineup;
  return lineup.map((player) => superUtilityFielder(player, tuning));
}

function heroLineup<T extends Player>(
  lineup: readonly T[],
  fixture: ExhibitionFixture,
  tuning?: ExtendedQuirkTuning,
): readonly T[] {
  if (!tuning || !fixture.differentiation?.quirks) return lineup;
  return lineup.map((player) =>
    heroFielding(player, fixture.competitionPhase === 'postseason', tuning),
  );
}

function fieldersForContext(defense: ExhibitionTeam, enabled: boolean, quirks?: boolean) {
  return enabled && quirks ? defense.lineup.map(runtimeFielder) : defense.lineup;
}

function coachedPlayer<T extends Player>(
  player: T,
  club: ExhibitionTeam,
  fixture: ExhibitionFixture,
  opening?: ExhibitionFixture,
  extended?: ExtendedQuirkTuning,
): T {
  const openingClub = opening?.[club.id === fixture.away.id ? 'away' : 'home'];
  const eligible =
    openingClub &&
    [...openingClub.lineup, openingClub.startingPitcher].some(({ id }) => id === player.id);
  const coach =
    extended && fixture.differentiation?.quirks && fixture.differentiation.modifiers && eligible
      ? coachModifier(player, openingClub, fixture.seed, extended)
      : undefined;
  return coach ? { ...player, modifiers: [...(player.modifiers ?? []), coach] } : player;
}

function applyExtendedBatter(
  batter: import('#models/exhibition').LineupPlayer,
  defense: ExhibitionTeam,
  state: GameState,
  fixture: ExhibitionFixture,
  opening?: ExhibitionFixture,
  extended?: ExtendedQuirkTuning,
) {
  if (!extended || !fixture.differentiation?.quirks) return batter;
  const againstStarter = Boolean(
    opening &&
    defense.startingPitcher.id ===
      opening[state.batting === 'away' ? 'home' : 'away'].startingPitcher.id &&
    opening[state.batting].lineup.some(({ id }) => id === batter.id),
  );
  return extendedBatter(
    batter,
    againstStarter,
    fixture.competitionPhase === 'postseason',
    extended,
  );
}

function extendedRepertoire(
  pitches: PitchRepertoire,
  pitcher: Player,
  enabled: boolean,
  extended?: ExtendedQuirkTuning,
): PitchRepertoire {
  if (!enabled) return pitches;
  const repertoire = quirkPitchUsage(pitches, pitcher);
  return extended ? extendedVelocity(repertoire, pitcher, extended) : repertoire;
}

function quirkPitchUsage(pitches: PitchRepertoire, pitcher: Player): PitchRepertoire {
  const kb = quirkStrength(pitcher, 'kbSpecialist');
  if (kb > 0)
    return [
      { kind: 'knuckleball', velocity: 68 + kb * 8, usage: 0.85 },
      {
        kind: 'fastball',
        velocity: pitches.find(({ kind }) => kind === 'fastball')?.velocity ?? 88,
        usage: 0.15,
      },
    ];
  const flame = quirkStrength(pitcher, 'flamethrower');
  const [first, ...rest] = pitches.map((pitch) =>
    pitch.kind === 'fastball' && flame > 0 ? { ...pitch, usage: 0.55 + flame * 0.4 } : pitch,
  );
  return [first, ...rest];
}

function runtimeFielder<T extends Player>(player: T): T {
  const strength = quirkStrength(player, 'defensiveSpecialist');
  if (!strength) return player;
  const shift = (value = 0) => Math.min(1, value + strength * 0.04);
  return {
    ...player,
    traits: { ...player.traits, reads: shift(player.traits?.reads) },
    fieldingProfile: {
      ...player.fieldingProfile,
      handling: shift(player.fieldingProfile?.handling),
      exchange: shift(player.fieldingProfile?.exchange),
    },
  };
}
