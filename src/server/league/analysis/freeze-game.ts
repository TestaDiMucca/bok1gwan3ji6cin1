import { pendingExpiryPlayers } from '#server/offseason/market/expiry';
import { freezeCivicSupport } from '#server/civic/game-support';
import { freezeQuirkContext } from './quirk-context.ts';
import { freezeAwardClocks } from '#server/awards/modifiers';
import { prepareManagerStrategy } from '#server/league/managers/strategy/repository';
import { projectRoster, type FrozenReadiness } from '#server/players/readiness/repository';
import type { ExhibitionTeam, Player } from '#models/exhibition';
import { differentiationPolicy } from '#data/differentiation/policy';
import { readClubAnalysis, freezeClubAnalysis, clubPlayers } from '#server/league/analysis/pregame';
import { freezeMomentum, readPlayerMomentum } from '#server/league/analysis/momentum-history';
import { readSeasonManager } from '#server/league/managers/assignments';
import { seasonCoaches } from '#server/coaching/staff';
import { managerPersonalityTuning } from '#data/simulation/managers/personalities';
import { neutralManagerTraits } from '#models/league/manager';
import { strategyPolicy } from '#simulation/decisions/managers/strategy/policy';
import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import { tuningForNewGame } from '#data/simulation/season-engine';
import { randomFor } from '#helpers/generation/selection';
import type { SimulationTuning } from '#simulation/models/tuning';
import type { LineupPolicy } from '#simulation/models/lineup-policy';
import type { StrategyPolicy } from '#models/league/manager-strategy';
import { leagueGameInputs } from '#server/league/game/game-inputs';
import { teamGameNumber } from '#server/league/scheduling/schedule-repository';
import { readInjuredList } from '#server/league/workload/injured-list';
import { recentPitching } from '#server/league/workload/recent-pitching';
import { pitcherBattingExperience } from '#server/league/game/pitcher-batting-experience';
import { recentLineupWorkload } from '#server/league/workload/lineup-workload';
import { readRotationWorkload } from '#server/league/workload/rotation-workload';
import { readPark } from '#server/cities/parks/repository';
import { readCity } from '#server/cities/repository';
import { readRecords } from '#server/league/stats/stats-repository';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import type { FrozenParkContext } from '#models/park';
import type { DatabaseSync } from 'node:sqlite';
import type { DifferentiationSwitches } from '#models/differentiation';
import type { GamePhase, LeagueRules } from '#models/league/league';
import type { FrozenGame } from '#server/games/playback';
import { freezeInjuryExposure } from '#server/players/time/injury';
import { type StoredSeason, readSeason, readTeamRoster } from '#server/league/repository';

interface AnalysisFixture {
  readonly id: string;
  readonly seasonId: string;
  readonly awaySeasonId: string | null;
  readonly homeId: string;
  readonly awayId: string;
  readonly scheduledAt: number | null;
  readonly phase: GamePhase;
}

/** A short deferred read transaction gives both clubs one committed history boundary. */
export function freezeGame(...args: Parameters<typeof freezeInputs>): FrozenGame {
  const [database] = args;
  const freeze = () => {
    const fixture = args[2];
    const context = (id: string) => {
      const row = database
        .prepare(
          `SELECT s.league_id,s.classification FROM seasons s
        JOIN leagues l ON l.id=s.league_id WHERE s.id=? AND l.competition_kind='ordinary'`,
        )
        .get(id);
      return row
        ? {
            seasonId: id,
            leagueId: String(row.league_id),
            tier: String(row.classification) as import('#models/league/classification').LeagueClass,
          }
        : undefined;
    };
    return {
      ...freezeInputs(...args),
      honorContext: {
        away: context(fixture.awaySeasonId ?? fixture.seasonId),
        home: context(fixture.seasonId),
      },
      injuryExposure: freezeInjuryExposure(database, fixture, args[6] ?? Date.now()),
      trackGrandSlams: true as const,
    };
  };
  if (database.isTransaction) return freeze();
  database.exec('BEGIN DEFERRED');
  try {
    const frozen = freeze();
    database.exec('COMMIT');
    return frozen;
  } catch (error) {
    if (database.isTransaction) database.exec('ROLLBACK');
    throw error;
  }
}

function freezeInputs(
  database: DatabaseSync,
  seasons: ReadonlyMap<string, StoredSeason>,
  fixture: AnalysisFixture,
  slate: number,
  tuningOverride?: LeagueTuningId,
  differentiation?: DifferentiationSwitches,
  frozenAt = Date.now(),
): FrozenGame {
  const season = seasons.get(fixture.seasonId);
  const awayRoster = availableRoster(database, fixture.awayId);
  const homeRoster = availableRoster(database, fixture.homeId);
  if (!season || !awayRoster || !homeRoster)
    throw new Error(`Missing season or roster for ${fixture.id}.`);
  const away = rosterWithRecord(database, awayRoster, fixture.awaySeasonId ?? season.id);
  const home = rosterWithRecord(database, homeRoster, season.id);
  const tuningProfile = tuningOverride ?? tuningForNewGame(season.engine, season.tuningProfile);
  const tuning: SimulationTuning = leagueTuningProfiles[tuningProfile];
  const switches = differentiation ?? tuning.differentiation ?? { modifiers: false, quirks: false };
  const lineupPolicy = season.engine >= 7 ? tuning.lineup : undefined;
  const scheduledAt = season.mode === 'real-time' ? (fixture.scheduledAt ?? undefined) : undefined;
  const seed = Math.floor(randomFor(season.seed, fixture.id)() * 2 ** 32);
  const readiness: Record<string, FrozenReadiness['players'][string]> = {};
  const history = momentumHistory(database, [away, home], switches, tuning, fixture.id, frozenAt);
  const inputs = (roster: typeof away, seasonId: string) => {
    const club = freezeClub(
      database,
      momentumRoster(projectRoster(database, roster, seasonId, readiness, frozenAt), history),
      seasonId,
      slate,
      season.engine,
      lineupPolicy,
      scheduledAt,
      season.engine >= 7 ? switches : { modifiers: false, quirks: false },
      seed,
      tuning.managerStrategy,
      tuning.managerQuirkTuning,
      tuning.v3?.newQuirks,
    );
    const ordinary = database
      .prepare(
        `SELECT 1 FROM seasons s JOIN leagues l ON l.id=s.league_id
      WHERE s.id=? AND l.competition_kind='ordinary'`,
      )
      .get(seasonId);
    if (!ordinary || season.engine < 7 || !lineupPolicy || !tuning.managerStrategy) return club;
    const staff = seasonCoaches(database, seasonId, roster.team.id);
    const bench = staff.bench;
    const lineup = club.roster.lineup.map(({ id, position }) => ({ id, position }));
    const coaching = {
      ...(bench && {
        bench: {
          id: bench.id,
          name: bench.name,
          strategy: {
            policy: strategyPolicy(lineupPolicy, tuning.managerStrategy, bench.traits),
            managerId: null,
            managerRevision: bench.revision,
            traits: bench.traits,
            plan: {
              version: 1 as const,
              baseline: bench.id,
              managerId: null,
              managerRevision: bench.revision,
              completedGames: 0,
              lineup,
              rotation: [],
              nextDue: [],
              changedAt: {},
            },
          },
        },
      }),
      ...(staff.batting && {
        batting: { id: staff.batting.id, strength: staff.batting.strengths.batting },
      }),
      ...(staff.pitching && {
        pitching: { id: staff.pitching.id, strength: staff.pitching.strengths.pitching },
      }),
    };
    return { ...club, roster: { ...club.roster, team: { ...club.roster.team, coaching } } };
  };
  const awayInput = inputs(away, fixture.awaySeasonId ?? season.id);
  const parkContext = frozenParkContext(database, home.team.parkId);
  const homeInput = { ...inputs(home, season.id), parkContext };
  const base = leagueGameInputs({
    away: awayInput,
    home: homeInput,
    seed,
    phase: fixture.phase,
    rules: JSON.parse(season.rules) as LeagueRules,
    tuningProfile,
    engine: season.engine,
    lineupPolicy,
    utilityEnabled: utilityAvailable(tuning, switches),
  });
  const awardClocks = freezeAwardClocks(database, [fixture.homeId, fixture.awayId]);
  if (season.engine < 7)
    return {
      ...base,
      ...(awardClocks.length && { awardClocks }),
      readiness: { policyVersion: 1, players: readiness },
      tuningProfile,
      engine: season.engine,
      scorerVersion: season.scorerVersion,
    };
  const game = {
    ...base.fixture,
    differentiation: switches,
    differentiationPolicy: {
      ...differentiationPolicy,
      ...(tuning.v3?.newQuirks && { newQuirks: tuning.v3.newQuirks }),
    },
  };
  const contextual = base.pregameForfeit
    ? game
    : freezeGameContext(
        database,
        game,
        season.id,
        fixture.awaySeasonId,
        frozenAt,
        tuning,
        fixture.scheduledAt ?? frozenAt,
      );
  return {
    ...base,
    ...(awardClocks.length && { awardClocks }),
    readiness: { policyVersion: 1, players: readiness },
    fixture: contextual,
    analysis: { away: awayInput.analysis, home: homeInput.analysis },
    tuningProfile,
    engine: season.engine,
    scorerVersion: season.scorerVersion,
  };
}

function freezeGameContext(
  database: DatabaseSync,
  game: import('#models/exhibition').ExhibitionFixture,
  seasonId: string,
  awaySeasonId: string | null,
  at: number,
  tuning: SimulationTuning,
  scheduledAt: number,
) {
  return freezeQuirkContext(
    database,
    freezeCivicSupport(database, game, at, scheduledAt),
    seasonId,
    awaySeasonId ?? seasonId,
    at,
    tuning.v3?.newQuirks,
  );
}

function rosterWithRecord(
  database: DatabaseSync,
  roster: NonNullable<ReturnType<typeof readTeamRoster>>,
  seasonId: string,
) {
  const record = readRecords(database, seasonId).get(roster.team.id);
  return {
    ...roster,
    team: {
      ...roster.team,
      record: { wins: record?.wins ?? 0, losses: record?.losses ?? 0 },
    },
  };
}

function utilityAvailable(tuning: SimulationTuning, switches: DifferentiationSwitches) {
  return Boolean(tuning.v3?.extendedQuirks?.superUtilityFieldingPenalty && switches.quirks);
}

function momentumHistory(
  database: DatabaseSync,
  clubs: readonly NonNullable<ReturnType<typeof readTeamRoster>>[],
  switches: DifferentiationSwitches,
  tuning: SimulationTuning,
  gameId: string,
  frozenAt: number,
) {
  if (!switches.quirks || !tuning.v3?.extendedQuirks?.momentum) return undefined;
  const ids = clubs.flatMap((club) =>
    [...club.lineup, ...club.bench, ...club.rotation, ...club.bullpen]
      .filter(({ quirks }) => quirks?.some(({ key }) => key === 'momentum'))
      .map(({ id }) => id),
  );
  return readPlayerMomentum(database, ids, { gameId, completedBefore: frozenAt });
}

function momentumRoster(
  roster: NonNullable<ReturnType<typeof readTeamRoster>>,
  history: ReturnType<typeof readPlayerMomentum> | undefined,
) {
  if (!history) return roster;
  return {
    ...roster,
    lineup: freezeMomentum(roster.lineup, history),
    bench: freezeMomentum(roster.bench, history),
    rotation: freezeMomentum(roster.rotation, history),
    bullpen: freezeMomentum(roster.bullpen, history),
  };
}

export function frozenParkContext(
  database: DatabaseSync,
  parkId?: string | null,
): FrozenParkContext | undefined {
  const park = parkId ? readPark(database, parkId) : undefined;
  const city = park ? readCity(database, park.cityId) : undefined;
  if (!park || !city) return undefined;
  return {
    id: park.id,
    revision: park.revision,
    cityId: park.cityId,
    city: city.name,
    name: park.name,
    capacity: park.capacity,
    tier: park.tier,
    wallDistances: { ...park.wallDistances },
    quirks: park.quirks.map((quirk) => ({ ...quirk })),
    policy: {
      ...parkEffectPolicy,
      neutralWalls: { ...parkEffectPolicy.neutralWalls },
    },
  };
}

function freezeClub(
  database: DatabaseSync,
  roster: NonNullable<ReturnType<typeof readTeamRoster>>,
  seasonId: string,
  slate: number,
  engine: number,
  lineupPolicy: LineupPolicy | undefined,
  scheduledAt: number | undefined,
  switches: DifferentiationSwitches,
  seed: number,
  strategyEnabled: SimulationTuning['managerStrategy'],
  managerQuirkTuning: SimulationTuning['managerQuirkTuning'],
  expanded?: import('#data/differentiation/new-quirk-tuning').NewQuirkTuning,
) {
  const clubId = roster.team.id;
  const active = engine >= 5;
  if (active) roster = { ...roster, injuredList: readInjuredList(database, clubId) };
  const workload = lineupPolicy
    ? recentLineupWorkload(database, clubId, seasonId, scheduledAt, Boolean(strategyEnabled))
    : undefined;
  const observations = readClubAnalysis(database, clubId, seasonId, workload);
  const manager = readSeasonManager(database, seasonId, clubId);
  const composedPolicy = composeManagerPolicy(
    lineupPolicy,
    strategyEnabled,
    manager,
    switches.quirks,
  );
  const managedTeam = managerTeam(
    roster.team,
    manager,
    engine,
    switches.quirks,
    observations,
    workload,
    managerQuirkTuning,
  );
  const frozen = freezeRoster(
    database,
    { ...roster, team: managedTeam },
    observations,
    seed,
    switches,
    composedPolicy,
    expanded,
  );
  roster = frozen.roster;
  const analysis = frozen.analysis;
  roster = prepareManagerStrategy(
    database,
    roster,
    seasonId,
    manager,
    lineupPolicy,
    switches.quirks,
    strategyEnabled,
    composedPolicy,
  );
  applyRecommendations(workload, analysis.recommendations, lineupPolicy);
  return {
    analysis,
    roster,
    gameNumber: teamGameNumber(database, seasonId, slate, clubId),
    ...frozenClubWorkload(
      database,
      roster,
      seasonId,
      clubId,
      active,
      engine,
      scheduledAt,
      lineupPolicy,
      workload,
    ),
  };
}

function composeManagerPolicy(
  lineupPolicy: LineupPolicy | undefined,
  tuning: SimulationTuning['managerStrategy'],
  manager: ReturnType<typeof readSeasonManager>,
  quirksEnabled: boolean,
): StrategyPolicy | undefined {
  return lineupPolicy && tuning
    ? strategyPolicy(
        lineupPolicy,
        tuning,
        manager?.traits ?? neutralManagerTraits,
        quirksEnabled ? manager?.quirks : undefined,
      )
    : undefined;
}

function managerTeam(
  team: NonNullable<ReturnType<typeof readTeamRoster>>['team'],
  manager: ReturnType<typeof readSeasonManager>,
  engine: number,
  quirksEnabled: boolean,
  observations: ReturnType<typeof readClubAnalysis>,
  workload: ReturnType<typeof recentLineupWorkload> | undefined,
  managerQuirkTuning: SimulationTuning['managerQuirkTuning'],
) {
  return {
    ...team,
    ...(manager ? {} : { managerAbsent: true }),
    ...(quirksEnabled ? intentionalManager(engine, manager) : {}),
    managerQuirks: quirksEnabled ? manager?.quirks : undefined,
    ...(manager && managerQuirkTuning && { managerQuirkTuning }),
    managerPersonalityPolicy: managerPersonalityTuning,
    managerPitchingResearch: Object.fromEntries(
      Object.entries(observations.samples).filter(([, sample]) => sample.role === 'pitcher'),
    ),
    managerResearch: workload ? Object.fromEntries(workload.seasonBatting) : undefined,
  };
}

function intentionalManager(engine: number, manager: ReturnType<typeof readSeasonManager>) {
  return engine >= 9
    ? {
        intentionalWalkCareful:
          manager?.quirks?.find((quirk) => quirk.key === 'careful')?.strength ?? 0,
      }
    : {};
}

function applyRecommendations(
  workload: ReturnType<typeof recentLineupWorkload> | undefined,
  recommendations: readonly string[],
  policy?: LineupPolicy,
) {
  if (!workload || !policy) return;
  for (const id of recommendations) {
    const current = workload.recent.get(id);
    if (current)
      (workload.recent as Map<string, typeof current>).set(id, {
        ...current,
        consecutiveStarts: Math.max(policy.rest.consecutiveStarts, current.consecutiveStarts),
      });
  }
}

function freezeRoster(
  db: DatabaseSync,
  roster: NonNullable<ReturnType<typeof readTeamRoster>>,
  observations: ReturnType<typeof readClubAnalysis>,
  seed: number,
  switches: DifferentiationSwitches,
  composedPolicy?: StrategyPolicy,
  expanded?: import('#data/differentiation/new-quirk-tuning').NewQuirkTuning,
) {
  const pool: ExhibitionTeam = {
    ...roster.team,
    lineup: roster.lineup,
    startingPitcher: roster.rotation[0],
    available: {
      bench: roster.bench,
      relief: [...roster.rotation, ...roster.bullpen].map((pitcher) => ({
        ...pitcher,
        workloadRole: 'starter',
      })),
    },
  };
  const samples = { ...observations.samples };
  for (const { id } of roster.injuredList ?? []) delete samples[id];
  const frozen = freezeClubAnalysis(
    db,
    pool,
    { ...observations, samples },
    seed,
    switches,
    composedPolicy,
    new Set((roster.injuredList ?? []).map(({ id }) => id)),
    expanded,
  );
  const profiles = new Map(clubPlayers(frozen.club).map((player) => [player.id, player]));
  const project = <T extends Player>(player: T): T => ({ ...player, ...profiles.get(player.id) });
  return {
    analysis: frozen.analysis,
    roster: {
      ...roster,
      team: { ...roster.team, modifiers: frozen.club.modifiers },
      lineup: roster.lineup.map(project),
      bench: roster.bench.map(project),
      rotation: roster.rotation.map(project),
      bullpen: roster.bullpen.map(project),
    },
  };
}

function frozenClubWorkload(
  database: DatabaseSync,
  roster: NonNullable<ReturnType<typeof readTeamRoster>>,
  seasonId: string,
  clubId: string,
  active: boolean,
  engine: number,
  scheduledAt: number | undefined,
  lineupPolicy: LineupPolicy | undefined,
  workload: ReturnType<typeof recentLineupWorkload> | undefined,
) {
  return {
    ...(active && { recentPitches: recentPitching(database, clubId) }),
    ...(engine >= 7 && {
      pitcherBatting: pitcherBattingExperience(database, clubId),
      nonDhHome:
        (
          JSON.parse(
            readSeason(database, roster.team.leagueId)?.rules ?? '{}',
          ) as Partial<LeagueRules>
        ).designatedHitter === false,
      pitcherBattingExperienceOnly: roster.team.classification === 'moon',
    }),
    ...(lineupPolicy && { lineupWorkload: workload }),
    ...(lineupPolicy?.rotation && {
      rotationWorkload: readRotationWorkload(
        database,
        clubId,
        seasonId,
        lineupPolicy.rotation,
        scheduledAt,
      ),
    }),
  };
}

function availableRoster(database: DatabaseSync, teamId: string) {
  const roster = readTeamRoster(database, teamId);
  if (!roster) return roster;
  const held = pendingExpiryPlayers(database, teamId);
  const available = ({ id }: { id: string }) => !held.has(id);
  return {
    ...roster,
    lineup: roster.lineup.filter(available),
    bench: roster.bench.filter(available),
    rotation: roster.rotation.filter(available),
    bullpen: roster.bullpen.filter(available),
  };
}
