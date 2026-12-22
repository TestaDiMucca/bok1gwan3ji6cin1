import {
  catcherPitchMix,
  catcherPitchTargets,
  prepareCatcherDefense,
  type CatcherGuidanceTuning,
} from '#simulation/decisions/catchers/guidance';
import {
  coachModifier,
  extendedBatter,
  extendedVelocity,
  heroPitcher,
  heroFielding,
  superUtilityFielder,
  fieldingQuirks,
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
import { shakenPitcher } from './composure.ts';
import { slothStrength } from './doldrums.ts';
import { momentumBatter, momentumPitcher } from './momentum.ts';
import { batterAt, battingOrder, fieldingLineup, gamePlayers } from '#simulation/rules/assignments';

export function pitchContext(
  fixture: ExhibitionFixture,
  defense: ExhibitionTeam,
  state: GameState,
  extended?: ExtendedQuirkTuning,
  opening?: ExhibitionFixture,
  shakenMagnitude?: number,
  catcherTuning?: CatcherGuidanceTuning,
  arsenalJudgment?: boolean,
) {
  const switches = fixture.differentiation;
  const policy = fixture.differentiationPolicy;
  const offense = fixture[state.batting];
  const original = batterAt(offense, state.nextBatter[state.batting]);
  if (!original) throw new Error('A vacant batting slot cannot enter pitch context.');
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
  const atHome = <T extends Player>(player: T, home: boolean, club: ExhibitionTeam): T => {
    const stripped = strip(player);
    const clean = club.managerAbsent ? { ...stripped, pepTalk: undefined } : stripped;
    const strength =
      home && switches?.quirks && extended?.homesick ? quirkStrength(clean, 'homesick') : 0;
    if (!strength || !policy) return clean;
    return {
      ...clean,
      modifiers: [
        ...(clean.modifiers ?? []),
        {
          kind: 'hot',
          magnitude: policy.formStrength * strength,
          remainingInnings: state.inning + 1,
        },
      ],
    };
  };
  const team = (club: ExhibitionTeam): ExhibitionTeam => ({
    ...club,
    modifiers: switches?.modifiers ? club.modifiers : undefined,
  });
  const rawBatter = enabled
    ? runtimeBatter(
        atHome(augment(original, offense), state.batting === 'home', offense),
        team(offense),
        clock,
        Boolean(state.bases[1] || state.bases[2]),
        policy!,
      )
    : original;
  const doldrums = activeDoldrums(fixture);
  const batter = groundRunningBatter(rawBatter, state, doldrums, clock);
  const rawPitcher = shakenPitcher(defense.startingPitcher, shakenMagnitude);
  const basePitcher = enabled
    ? runtimePitcher(
        atHome(augment(rawPitcher, defense), state.batting === 'away', defense),
        team(defense),
        clock,
        policy!,
        Boolean(state.bases[1] || state.bases[2]),
      )
    : rawPitcher;
  const adjustedPitcher =
    extended && switches?.quirks
      ? heroFielding(
          heroPitcher(basePitcher, fixture.competitionPhase === 'postseason', extended),
          fixture.competitionPhase === 'postseason',
          extended,
        )
      : basePitcher;
  const momentum = momentumPolicy(fixture, extended);
  const newQuirks = switches?.quirks || doldrums ? policy?.newQuirks : undefined;
  const pitcher = momentumPitcher(
    fieldingQuirks(adjustedPitcher, newQuirks, doldrums, clock, Boolean(switches?.quirks)),
    momentum,
  );
  const lineup = battingOrder(offense).filter((player) => player !== null);
  const activeLineup = enabled
    ? lineup.map((player) =>
        runtimeBatter(
          atHome(augment(player, offense), state.batting === 'home', offense),
          team(offense),
          clock,
          Boolean(state.bases[1] || state.bases[2]),
          policy!,
        ),
      )
    : lineup;
  const activeBatter = momentumBatter(
    applyExtendedBatter(batter, defense, state, fixture, opening, extended),
    momentum,
  );
  return {
    offense: {
      ...offense,
      lineup: heroLineup(activeLineup, fixture, extended).map((player) =>
        momentumBatter(player, momentum),
      ),
    },
    defense: prepareCatcherDefense(
      {
        ...defense,
        lineup: utilityDefense(
          heroLineup(fieldersForContext(defense, enabled, switches?.quirks), fixture, extended).map(
            (player) =>
              fieldingQuirks(player, newQuirks, doldrums, clock, Boolean(switches?.quirks)),
          ),
          fixture,
          extended,
        ),
        startingPitcher: pitcher,
      },
      catcherTuning,
    ),
    batter: activeBatter,
    pitcher,
    velocity: enabled ? modifierEffect(pitcher, team(defense), clock, policy!).form * 8 : 0,
    buntScale: 1 + (switches?.quirks ? quirkStrength(batter, 'finesse') : 0),
    batting: (tuning: BatterTuning) =>
      enabled ? batterDecisionTuning(batter, team(offense), clock, tuning, policy!) : tuning,
    pitching: (tuning: PitchingTuning) =>
      catcherPitchTargets(
        enabled ? pitcherDecisionTuning(pitcher, team(defense), clock, tuning, policy!) : tuning,
        defense,
        activeBatter,
        catcherTuning,
      ),
    repertoire: (pitches: PitchRepertoire, pitching?: PitchingTuning): PitchRepertoire => {
      const repertoire = extendedRepertoire(pitches, pitcher, Boolean(switches?.quirks), extended);
      return pitching
        ? catcherPitchMix(
            repertoire,
            pitching,
            defense,
            activeBatter,
            catcherTuning,
            arsenalJudgment,
          )
        : repertoire;
    },
  };
}

function activeDoldrums(fixture: ExhibitionFixture) {
  return fixture.differentiation?.quirks || fixture.differentiation?.modifiers
    ? fixture.differentiationPolicy?.doldrums
    : undefined;
}

function groundRunningBatter(
  batter: import('#models/exhibition').LineupPlayer,
  state: GameState,
  tuning: import('#data/differentiation/doldrums-tuning').DoldrumsTuning | undefined,
  clock: number,
) {
  if (!tuning || state.runs.away === state.runs.home) return batter;
  const penalty = slothStrength(batter, tuning, clock) * tuning.speed;
  return penalty ? { ...batter, groundSpeedPenalty: penalty } : batter;
}

function momentumPolicy(fixture: ExhibitionFixture, tuning?: ExtendedQuirkTuning) {
  return fixture.differentiation?.quirks ? tuning?.momentum : undefined;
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
  const fielders = fieldingLineup(defense);
  return enabled && quirks ? fielders.map(runtimeFielder) : fielders;
}

function coachedPlayer<T extends Player>(
  player: T,
  club: ExhibitionTeam,
  fixture: ExhibitionFixture,
  opening?: ExhibitionFixture,
  extended?: ExtendedQuirkTuning,
): T {
  const openingClub = opening?.[club.id === fixture.away.id ? 'away' : 'home'];
  const eligible = openingClub && gamePlayers(openingClub).some(({ id }) => id === player.id);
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
    gamePlayers(opening[state.batting]).some(({ id }) => id === batter.id),
  );
  return extendedBatter(
    batter,
    againstStarter,
    fixture.competitionPhase === 'postseason',
    extended,
    fixture.differentiationPolicy?.newQuirks,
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
