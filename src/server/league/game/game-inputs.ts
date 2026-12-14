import { chooseGameModifier } from '#simulation/differentiation/game-modifiers';
import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import type { ExhibitionFixture, ExhibitionTeam, LineupPlayer } from '#models/exhibition';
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
import type { RotationWorkload } from '#server/league/workload/rotation-workload';
import type { FrozenParkContext } from '#models/park';
import { StartingCardUnavailable } from '#errors/custom-errors';

interface ClubGame {
  readonly roster: Pick<LeagueTeamDetail, 'team' | 'lineup' | 'rotation' | 'park'> &
    Partial<Pick<LeagueTeamDetail, 'bench' | 'bullpen' | 'injuredList'>>;
  readonly gameNumber: number;
  readonly seed?: number;
  readonly recentPitches?: ReadonlyMap<string, number>;
  readonly pitcherBatting?: ReadonlyMap<string, number>;
  readonly nonDhHome?: boolean;
  readonly lineupWorkload?: LineupWorkload;
  readonly rotationWorkload?: RotationWorkload;
  readonly staffTuning?: StaffTuning;
  readonly parkContext?: FrozenParkContext;
}

interface LeagueGame {
  readonly away: ClubGame;
  readonly home: ClubGame;
  readonly seed: number;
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
  rules,
  phase,
  tuningProfile,
  engine = 3,
  lineupPolicy,
  utilityEnabled = false,
}: LeagueGame) {
  const { designatedHitter: dh } = rules;
  const { awayCard, homeCard } = gameCards(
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
    lineupPolicy,
    seed,
  );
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
    designatedHitter: rules.designatedHitter,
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
  policy?: LineupPolicy,
  seed?: number,
) {
  if (engine < 7) {
    const pitcherBats = engine === 4 && !dh;
    return {
      awayCard: { club: gameTeam(away, pitcherBats, engine >= 5, dh), legal: true },
      homeCard: { club: gameTeam(home, pitcherBats, engine >= 5, dh), legal: true },
    };
  }
  const awayCard = prepareStartingCard({ ...away, seed }, dh, Boolean(policy));
  const homeCard = prepareStartingCard({ ...home, seed }, dh, Boolean(policy));
  if (!policy || !awayCard.legal || !homeCard.legal) return { awayCard, homeCard };
  return {
    awayCard: {
      ...awayCard,
      club: applyOpeningPolicy(awayCard.club, away, homeCard.club, phase, policy),
    },
    homeCard: {
      ...homeCard,
      club: applyOpeningPolicy(homeCard.club, home, awayCard.club, phase, policy),
    },
  };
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

export function prepareStartingCard(
  {
    roster,
    gameNumber,
    recentPitches = new Map(),
    pitcherBatting = new Map(),
    nonDhHome,
    rotationWorkload,
    staffTuning,
  }: ClubGame,
  dh: boolean,
  prepareTraining: boolean,
) {
  function profile(pitcher: LeaguePitcher, prior: number) {
    return {
      ...pitcher,
      trainedPitcher: true,
      pitcherBattingFamiliarity: Math.min(1, prior + (pitcherBatting.get(pitcher.id) ?? 0) / 80),
    };
  }
  const team = {
    ...completeRoster(roster),
    lineup: normalizePositions(roster.lineup, prepareTraining),
    bench: normalizePositions(roster.bench ?? [], prepareTraining),
    bullpen: (roster.bullpen ?? []).map((pitcher) => profile(pitcher, nonDhHome ? 0.15 : 0)),
    rotation: roster.rotation.map((pitcher) => profile(pitcher, nonDhHome ? 0.35 : 0.06)),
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
  const { id, name, firstName, lastName, bats, traits, battingProfile } = starter;
  return [
    ...positionPlayers,
    { id, name, firstName, lastName, bats, traits, battingProfile, position: 'P' },
  ];
}
