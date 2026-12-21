import { chooseGameModifier } from '#simulation/differentiation/game-modifiers';
import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import type {
  AvailablePitcher,
  ExhibitionFixture,
  ExhibitionTeam,
  FieldingPosition,
  LineupPlayer,
} from '#models/exhibition';
import type { LeaguePitcher, LeagueRules, LeagueTeamDetail } from '#models/league/league';
import type { GameForfeit } from '#models/game-result';
import type { PitchingMatchup } from '#simulation/decisions/pitch-contact/pitching';
import type { SimulationEngine } from '#simulation/game';
import type { LineupPolicy, LineupWorkload } from '#simulation/models/lineup-policy';
import {
  activateSuperUtility,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import { ensureDesignatedHitter, openWithLineup, startingCard } from './starting-card.ts';
import { emergencyStartingCard } from './emergency-card.ts';
import type { StaffTuning } from '#simulation/models/manager-policy';
import type { RotationWorkload } from '#server/baseball/league/workload/rotation-workload';
import type { FrozenParkContext } from '#models/park';
import { StartingCardUnavailable } from '#errors/custom-errors';
import { battingValue } from '#simulation/decisions/managers/manager';
import { assertLineupRuleCompatibility } from '#models/league/playing-rules';
import { twoWayReserves } from './two-way.ts';
import { workloadBudget } from '#simulation/decisions/workload';
import { tinkerBattingOrder } from '#simulation/decisions/managers/personalities/tinker-lineup';
import { preferWeakestNinth } from '#simulation/decisions/managers/batting-order';
import type { SimulationTuning } from '#simulation/models/tuning';

interface ClubGame {
  readonly roster: Pick<LeagueTeamDetail, 'team' | 'lineup' | 'rotation' | 'park'> &
    Partial<Pick<LeagueTeamDetail, 'bench' | 'bullpen' | 'injuredList'>>;
  readonly gameNumber: number;
  readonly seed?: number;
  readonly recentPitches?: ReadonlyMap<string, number>;
  readonly pitcherBatting?: ReadonlyMap<string, number>;
  readonly nonDhHome?: boolean;
  readonly pitcherBattingExperienceOnly?: boolean;
  readonly lineupWorkload?: LineupWorkload;
  readonly rotationWorkload?: RotationWorkload;
  readonly staffTuning?: StaffTuning;
  readonly parkContext?: FrozenParkContext;
}

interface LeagueGame {
  readonly away: ClubGame;
  readonly home: ClubGame;
  readonly seed: number;
  readonly lineupSeed?: number;
  readonly rules: LeagueRules;
  readonly phase: 'regular' | 'postseason';
  readonly tuningProfile: LeagueTuningId;
  readonly engine?: SimulationEngine;
  readonly lineupPolicy?: LineupPolicy;
  readonly utilityEnabled?: boolean;
}

export function leagueGameInputs({
  away,
  home,
  seed,
  lineupSeed = seed,
  rules,
  phase,
  tuningProfile,
  engine = 3,
  lineupPolicy,
  utilityEnabled = false,
}: LeagueGame) {
  const { designatedHitter: dh } = rules;
  assertLineupRuleCompatibility(rules);
  const cards = gameCards(
    utilityClub(
      { ...away, staffTuning: leagueTuningProfiles[tuningProfile].staff },
      utilityEnabled,
    ),
    utilityClub(
      { ...home, staffTuning: leagueTuningProfiles[tuningProfile].staff },
      utilityEnabled,
    ),
    engine,
    dh,
    phase,
    leagueTuningProfiles[tuningProfile].staff!,
    lineupPolicy,
    lineupSeed,
    rules.generalDesignatedHitter ?? false,
    rules.continuousBattingOrder ?? false,
  );
  const tuning: SimulationTuning = leagueTuningProfiles[tuningProfile];
  const adjust = <T extends { club: ExhibitionTeam; legal: boolean }>(card: T): T =>
    card.legal && engine >= 7
      ? {
          ...card,
          club: tinkerBattingOrder(
            !dh && !rules.continuousBattingOrder
              ? preferWeakestNinth(
                  card.club,
                  lineupSeed,
                  tuning.lineup?.weakestNonDhNinthChance,
                  tuning,
                )
              : card.club,
            lineupSeed,
            rules.continuousBattingOrder ?? false,
            dh ? undefined : tuning,
          ),
        }
      : card;
  const awayCard = adjust(cards.awayCard);
  const homeCard = adjust(cards.homeCard);
  if (!awayCard.legal && !homeCard.legal)
    throw new Error(
      'Both clubs are short of a legal starting nine. Commissioner review is required.',
    );
  const pregameForfeit: GameForfeit | undefined =
    awayCard.legal && homeCard.legal
      ? undefined
      : {
          losingSide: awayCard.legal ? 'home' : 'away',
          inning: 1,
          stage: 'pregame',
          countsStats: false,
        };
  const fixture: ExhibitionFixture = {
    seed,
    competitionPhase: phase,
    park: home.roster.park,
    ...(home.parkContext && { parkContext: home.parkContext }),
    away: awayCard.club,
    home: homeCard.club,
    rules: gameRules(rules, phase, engine),
  };
  const gameModifier =
    engine >= 7 && !pregameForfeit
      ? chooseGameModifier(fixture, leagueTuningProfiles[tuningProfile].gameModifiers)
      : undefined;
  const pitchers: PitchingMatchup = {
    away: repertoire(awayCard.club),
    home: repertoire(homeCard.club),
  };
  return {
    fixture: gameModifier ? { ...fixture, gameModifier } : fixture,
    pitchers,
    tuning: leagueTuningProfiles[tuningProfile],
    ...(pregameForfeit && { pregameForfeit }),
  };
}

function gameRules(
  rules: LeagueGame['rules'],
  phase: LeagueGame['phase'],
  engine: SimulationEngine,
) {
  return {
    regulationInnings: rules.regulationInnings,
    ...(rules.defensiveAlignment && { defensiveAlignment: rules.defensiveAlignment }),
    ...(rules.mercyRule && { mercyRule: rules.mercyRule }),
    designatedHitter: rules.designatedHitter,
    ...(rules.generalDesignatedHitter && { generalDesignatedHitter: true }),
    ...(rules.continuousBattingOrder && { continuousBattingOrder: true }),
    automaticRunner:
      phase === 'regular' ? rules.regularSeasonAutomaticRunner : rules.postseasonAutomaticRunner,
    ...(engine >= 7 && { emergencyPitchingMargin: rules.emergencyPitchingMargin ?? 8 }),
    ...(engine >= 8 && { disengagementLimit: rules.disengagementLimit ?? 2 }),
  };
}

function utilityClub(club: ClubGame, enabled: boolean): ClubGame {
  if (!enabled) return club;
  return {
    ...club,
    roster: {
      ...club.roster,
      lineup: club.roster.lineup.map((player) => activateSuperUtility(player, enabled)),
      ...(club.roster.bench && {
        bench: club.roster.bench.map((player) => activateSuperUtility(player, enabled)),
      }),
    },
  };
}

function gameCards(
  away: ClubGame,
  home: ClubGame,
  engine: SimulationEngine,
  dh: boolean,
  phase: LeagueGame['phase'],
  staff: StaffTuning,
  policy?: LineupPolicy,
  seed?: number,
  generalDh = false,
  continuousOrder = false,
) {
  if (engine < 7 && (generalDh || continuousOrder))
    throw new Error('Moon lineup options require the current game engine.');
  if (engine < 7) {
    const pitcherBats = engine === 4 && !dh;
    return {
      awayCard: { club: gameTeam(away, pitcherBats, engine >= 5, dh), legal: true },
      homeCard: { club: gameTeam(home, pitcherBats, engine >= 5, dh), legal: true },
    };
  }
  const awayCard = prepareStartingCard({ ...away, seed }, dh, Boolean(policy));
  const homeCard = prepareStartingCard({ ...home, seed }, dh, Boolean(policy));
  if (!policy || !awayCard.legal || !homeCard.legal)
    return {
      awayCard: assignMoonLineup(
        awayCard,
        generalDh,
        continuousOrder,
        away.roster,
        away.recentPitches,
        staff,
      ),
      homeCard: assignMoonLineup(
        homeCard,
        generalDh,
        continuousOrder,
        home.roster,
        home.recentPitches,
        staff,
      ),
    };
  return {
    awayCard: assignMoonLineup(
      {
        ...awayCard,
        club: applyOpeningPolicy(awayCard.club, away, homeCard.club, phase, policy),
      },
      generalDh,
      continuousOrder,
      away.roster,
      away.recentPitches,
      staff,
    ),
    homeCard: assignMoonLineup(
      {
        ...homeCard,
        club: applyOpeningPolicy(homeCard.club, home, awayCard.club, phase, policy),
      },
      generalDh,
      continuousOrder,
      home.roster,
      home.recentPitches,
      staff,
    ),
  };
}

function assignMoonLineup<T extends { club: ExhibitionTeam; legal: boolean }>(
  card: T,
  generalDh: boolean,
  continuousOrder: boolean,
  roster: ClubGame['roster'],
  recentPitches: ReadonlyMap<string, number> | undefined,
  staff: StaffTuning,
): T {
  if (!card.legal || (!generalDh && !continuousOrder)) return card;
  if (continuousOrder) return { ...card, club: continuousOrderCard(card.club) };
  return {
    ...card,
    club: generalDhCard(card.club, roster, recentPitches ?? new Map(), staff),
  };
}

function startingFielders(team: ExhibitionTeam) {
  return {
    ...Object.fromEntries(
      team.lineup
        .filter(({ position }) => position !== 'DH')
        .map(({ id, position }) => [position, id]),
    ),
    P: team.startingPitcher.id,
  };
}

export function continuousOrderCard(team: ExhibitionTeam): ExhibitionTeam {
  const order = [...team.lineup, ...(team.available?.bench ?? [])];
  const unique = [...new Map(order.map((player) => [player.id, player])).values()];
  const battingOrder = team.managerAbsent
    ? unique
    : [...unique].sort((left, right) => battingValue(right) - battingValue(left));
  return {
    ...team,
    assignments: {
      battingOrder: battingOrder.map(({ id }) => id),
      fielders: startingFielders(team),
      pitcherSlot: battingOrder.findIndex(({ id }) => id === team.startingPitcher.id),
      continuousOrder: true,
    },
  };
}

export function generalDhCard(
  team: ExhibitionTeam,
  roster: Pick<ClubGame['roster'], 'bullpen'>,
  recentPitches: ReadonlyMap<string, number>,
  staff: StaffTuning,
): ExhibitionTeam {
  const dhSlot = team.lineup.findIndex(({ position }) => position === 'DH');
  const dh = team.lineup[dhSlot];
  const dhArm = dh ? availableDhPitcher(team, roster, dh, recentPitches, staff) : undefined;
  const relief = team.available?.relief ?? [];
  const otherRelief = relief.filter(({ id }) => id !== dh?.id);
  const covered = team.lineup
    .map((player, slot) => ({ player, slot }))
    .filter(({ player }) => player.position !== 'DH' && player.position !== 'P')
    .concat(
      dhArm ? [{ player: { ...team.startingPitcher, position: 'P' as const }, slot: -1 }] : [],
    )
    .sort(
      (left, right) =>
        battingValue(left.player) - battingValue(right.player) ||
        left.player.position.localeCompare(right.player.position),
    )[0];
  if (dhSlot < 0 || !dh || !covered) return team;
  const availableRelief = covered.slot < 0 && dhArm ? [...otherRelief, dhArm] : otherRelief;

  if (covered.slot < 0) {
    return {
      ...team,
      available: {
        bench: team.available?.bench ?? [],
        relief: availableRelief,
      },
      assignments: {
        battingOrder: team.lineup.map(({ id }) => id),
        fielders: startingFielders(team),
        dh: { slot: dhSlot, coveredPosition: 'P', coveredPlayerId: team.startingPitcher.id },
      },
    };
  }

  const coveredPlayer = team.lineup[covered.slot];
  const coveredPosition = coveredPlayer.position as FieldingPosition;
  const battingOrder = team.lineup.map(({ id }) => id);
  battingOrder[covered.slot] = team.startingPitcher.id;
  return {
    ...team,
    available: {
      bench: [
        ...(team.available?.bench ?? []).filter(({ id }) => id !== coveredPlayer.id),
        coveredPlayer,
      ],
      relief: availableRelief,
    },
    assignments: {
      battingOrder,
      fielders: startingFielders(team),
      pitcherSlot: covered.slot,
      dh: { slot: dhSlot, coveredPosition, coveredPlayerId: coveredPlayer.id },
    },
  };
}

function availableDhPitcher(
  team: ExhibitionTeam,
  roster: Pick<ClubGame['roster'], 'bullpen'>,
  dh: LineupPlayer,
  recentPitches: ReadonlyMap<string, number>,
  staff: StaffTuning,
): AvailablePitcher | undefined {
  const converted = twoWayReserves([dh], [], recentPitches).relief[0];
  const native = team.available?.relief.find(({ id }) => id === dh.id);
  const bullpenSlot = roster.bullpen?.findIndex(({ id }) => id === dh.id) ?? -1;
  const nativeBullpen =
    bullpenSlot >= 0 && dh.twoWay?.role === 'batter' && dh.trainedPitcher === true
      ? {
          ...roster.bullpen![bullpenSlot],
          workloadRole: (bullpenSlot < 2 ? 'long' : 'short') as AvailablePitcher['workloadRole'],
          recentPitches: recentPitches.get(dh.id) ?? 0,
        }
      : undefined;
  const pitcher = converted ?? native ?? nativeBullpen;
  return pitcher && workloadBudget(pitcher, staff) > (pitcher.recentPitches ?? 0)
    ? pitcher
    : undefined;
}

function repertoire(team: ExhibitionTeam): PitchingMatchup['away'] {
  return (
    (team.startingPitcher as Partial<LeaguePitcher>).repertoire ?? [
      { kind: 'fastball', velocity: 75 },
    ]
  );
}

function completeRoster(roster: ClubGame['roster']) {
  return { ...roster, bench: roster.bench ?? [], bullpen: roster.bullpen ?? [] };
}

function applyOpeningPolicy(
  team: ExhibitionTeam,
  club: ClubGame,
  opponent: ExhibitionTeam,
  phase: LeagueGame['phase'],
  policy: LineupPolicy,
) {
  const slot = (club.gameNumber - 1) % Math.max(1, club.roster.rotation.length);
  return openWithLineup(
    team,
    completeRoster(club.roster),
    slot,
    {
      phase,
      policy,
      opposingHand: opponent.startingPitcher.throws,
      workload: club.lineupWorkload,
      seed: club.seed,
    },
    club.recentPitches,
  );
}

export function pitcherWithExperience<T extends { id: string }>(
  pitcher: T,
  prior: number,
  experience: ReadonlyMap<string, number>,
) {
  return {
    ...pitcher,
    trainedPitcher: true,
    pitcherBattingFamiliarity: Math.min(1, prior + (experience.get(pitcher.id) ?? 0) / 80),
  };
}

export function prepareStartingCard(
  {
    roster,
    gameNumber,
    recentPitches = new Map(),
    pitcherBatting = new Map(),
    nonDhHome,
    pitcherBattingExperienceOnly = false,
    rotationWorkload,
    staffTuning,
  }: ClubGame,
  dh: boolean,
  prepareTraining: boolean,
) {
  function profile(pitcher: LeaguePitcher, prior: number) {
    return pitcherWithExperience(pitcher, pitcherBattingExperienceOnly ? 0 : prior, pitcherBatting);
  }
  const team = {
    ...completeRoster(roster),
    lineup: normalizePositions(roster.lineup, prepareTraining),
    bench: normalizePositions(roster.bench ?? [], prepareTraining),
    bullpen: (roster.bullpen ?? []).map((pitcher) =>
      profile(pitcher, pitcherBattingExperienceOnly ? 0 : nonDhHome ? 0.15 : 0),
    ),
    rotation: roster.rotation.map((pitcher) =>
      profile(pitcher, pitcherBattingExperienceOnly ? 0 : nonDhHome ? 0.35 : 0.06),
    ),
  };
  const slot = (gameNumber - 1) % Math.max(1, roster.rotation.length);
  try {
    const club = startingCard(team, slot, dh, recentPitches, rotationWorkload, staffTuning);
    if (club.lineup.length === 9) return { club, legal: true };
  } catch (error) {
    if (!(error instanceof StartingCardUnavailable)) throw error;
  }
  return emergencyStartingCard(
    team,
    slot,
    dh,
    recentPitches,
    rotationWorkload,
    staffTuning?.emergencyPositionPlayerGroundBallTendency,
  );
}

function normalizePositions<T extends LineupPlayer>(
  players: readonly T[],
  enabled: boolean,
): readonly T[] {
  return enabled ? players.map(withTrainedPositions) : players;
}

function gameTeam(
  { roster, gameNumber, recentPitches = new Map() }: ClubGame,
  pitcherBats: boolean,
  active: boolean,
  dh: boolean,
): ExhibitionTeam & { startingPitcher: LeaguePitcher } {
  if (!Number.isSafeInteger(gameNumber) || gameNumber < 1 || roster.rotation.length === 0) {
    throw new Error('A league game requires a positive club game number and a starting rotation.');
  }
  const slot = (gameNumber - 1) % roster.rotation.length;
  if (active)
    return startingCard(
      { ...roster, bench: roster.bench ?? [], bullpen: roster.bullpen ?? [] },
      slot,
      dh,
      recentPitches,
    );
  const startingPitcher = roster.rotation[slot];
  const lineup = pitcherBats
    ? pitcherLineup(roster.lineup, startingPitcher)
    : ensureDesignatedHitter(roster.lineup, [...roster.lineup, ...(roster.bench ?? [])]);
  return { ...roster.team, lineup, startingPitcher } satisfies ExhibitionTeam;
}

function pitcherLineup(
  lineup: readonly LineupPlayer[],
  starter: ExhibitionTeam['startingPitcher'],
): readonly LineupPlayer[] {
  const fielders = lineup.filter(({ position }) => position !== 'DH');
  const positionPlayers =
    fielders.length === 8
      ? fielders
      : ensureDesignatedHitter(fielders).filter(({ position }) => position !== 'DH');
  if (
    positionPlayers.length !== 8 ||
    new Set(positionPlayers.map(({ position }) => position)).size !== 8
  ) {
    throw new Error('A game without a designated hitter requires eight position players.');
  }
  const { id, name, firstName, lastName, nickname, bats, traits, battingProfile } = starter;
  return [
    ...positionPlayers,
    { id, name, firstName, lastName, nickname, bats, traits, battingProfile, position: 'P' },
  ];
}
