import { freezeUmpire } from '#server/baseball/umpires/selection';
import { pendingExpiryPlayers } from '#server/baseball/offseason/market/expiry';
import { freezeCivicSupport } from '#server/world/civic/game-support';
import { freezeQuirkContext } from './quirk-context.ts';
import { freezeAwardClocks } from '#server/baseball/awards/modifiers';
import { prepareManagerStrategy } from '#server/baseball/league/managers/strategy/repository';
import { projectRoster, type FrozenReadiness } from '#server/baseball/players/readiness/repository';
import type { ExhibitionTeam, Player } from '#models/exhibition';
import { differentiationPolicy } from '#data/differentiation/policy';
import {
  readClubAnalysis,
  freezeClubAnalysis,
  clubPlayers,
} from '#server/baseball/league/analysis/pregame';
import {
  freezeMomentum,
  readPlayerMomentum,
} from '#server/baseball/league/analysis/momentum-history';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import { seasonCoaches } from '#server/baseball/coaching/staff';
import { managerPersonalityTuning } from '#data/simulation/managers/personalities';
import { neutralManagerTraits } from '#models/league/manager';
import { strategyPolicy } from '#simulation/decisions/managers/strategy/policy';
import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import { tuningForNewGame } from '#data/simulation/season-engine';
import { randomFor } from '#helpers/generation/selection';
import type { SimulationTuning } from '#simulation/models/tuning';
import type { LineupPolicy } from '#simulation/models/lineup-policy';
import type { StrategyPolicy } from '#models/league/manager-strategy';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import { teamGameNumber } from '#server/baseball/league/scheduling/schedule-repository';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { recentPitching } from '#server/baseball/league/workload/recent-pitching';
import { pitcherBattingExperience } from '#server/baseball/league/game/pitcher-batting-experience';
import { recentLineupWorkload } from '#server/baseball/league/workload/lineup-workload';
import { readRotationWorkload } from '#server/baseball/league/workload/rotation-workload';
import { readPark } from '#server/world/cities/parks/repository';
import { readCity } from '#server/world/cities/repository';
import { readRecords } from '#server/baseball/league/stats/stats-repository';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import type { FrozenParkContext } from '#models/park';
import type { DatabaseSync } from 'node:sqlite';
import type { DifferentiationSwitches } from '#models/differentiation';
import type { GamePhase, LeagueRules } from '#models/league/league';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { freezeInjuryExposure } from '#server/baseball/players/time/injury';
import { freezeDiscipline } from '#server/baseball/discipline/freeze';
import { freezeOppositionReport } from './opposition.ts';
import { effectiveManager } from '#server/baseball/discipline/interims';
import { type StoredSeason, readSeason, readTeamRoster } from '#server/baseball/league/repository';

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
    const season = args[1].get(fixture.seasonId);
    const ordinary = database
      .prepare(
        `SELECT s.classification FROM seasons s JOIN leagues l ON l.id=s.league_id
      WHERE s.id=? AND l.competition_kind='ordinary'`,
      )
      .get(fixture.seasonId);
    const profile = season && (args[4] ?? tuningForNewGame(season.engine, season.tuningProfile));
    const tuning = profile && leagueTuningProfiles[profile];
    const discipline = ordinary
      ? freezeDiscipline(
          database,
          [
            { seasonId: fixture.awaySeasonId ?? fixture.seasonId, teamId: fixture.awayId },
            { seasonId: fixture.seasonId, teamId: fixture.homeId },
          ],
          ordinary.classification as import('#models/league/classification').LeagueClass,
          Boolean(
            season &&
            season.engine >= 9 &&
            tuning?.discipline &&
            (args[5] ?? (tuning && tuning.differentiation))?.quirks,
          ),
        )
      : undefined;
    const inputs = freezeInputs(
      args[0],
      args[1],
      fixture,
      args[3],
      args[4],
      args[5],
      args[6],
      discipline?.unavailable,
    );
    const context = (id: string) => {
      const row = database
        .prepare(
          `SELECT s.league_id,s.classification,s.ecosystem FROM seasons s
        JOIN leagues l ON l.id=s.league_id WHERE s.id=? AND l.competition_kind='ordinary'`,
        )
        .get(id);
      return row
        ? {
            seasonId: id,
            leagueId: String(row.league_id),
            tier: String(row.classification) as import('#models/league/classification').LeagueClass,
            ecosystem: String(row.ecosystem) as import('#models/league/ecosystem').LeagueEcosystem,
          }
        : undefined;
    };
    return {
      ...inputs,
      fixture: {
        ...inputs.fixture,
        ...(discipline?.context && { discipline: discipline.context }),
        ...frozenGameUmpire(database, fixture, inputs, args[6] ?? Date.now()),
      },
      ...(discipline && { disciplineService: discipline.service }),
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

function frozenGameUmpire(
  db: DatabaseSync,
  game: AnalysisFixture,
  inputs: FrozenGame,
  cutoff: number,
) {
  return inputs.tuning.umpire
    ? { umpire: freezeUmpire(db, game.id, game.seasonId, cutoff, inputs.fixture) }
    : {};
}

function freezeInputs(
  database: DatabaseSync,
  seasons: ReadonlyMap<string, StoredSeason>,
  fixture: AnalysisFixture,
  slate: number,
  tuningOverride?: LeagueTuningId,
  differentiation?: DifferentiationSwitches,
  frozenAt = Date.now(),
  suspended?: ReadonlySet<string>,
): FrozenGame {
  const season = seasons.get(fixture.seasonId);
  const awayRoster = availableRoster(database, fixture.awayId, suspended);
  const homeRoster = availableRoster(database, fixture.homeId, suspended);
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
      tuning.v3,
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
        batting: {
          id: staff.batting.id,
          strength: staff.batting.strengths.batting,
          adaptability: staff.batting.traits.adaptability,
        },
      }),
      ...(staff.pitching && {
        pitching: {
          id: staff.pitching.id,
          strength: staff.pitching.strengths.pitching,
          adaptability: staff.pitching.traits.adaptability,
        },
      }),
    };
    return { ...club, roster: { ...club.roster, team: { ...club.roster.team, coaching } } };
  };
  const awayInput = inputs(away, fixture.awaySeasonId ?? season.id);
  const parkContext = frozenParkContext(database, home.team.parkId, tuning.parkLayout === 1);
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
    differentiationPolicy: frozenDifferentiationPolicy(tuning.v3),
  };
  const contextual = freezeGameContext(
    database,
    game,
    season.id,
    fixture.awaySeasonId,
    frozenAt,
    tuning,
    fixture.scheduledAt ?? frozenAt,
    base.pregameForfeit,
  );
  const prepared = withOppositionReports(
    database,
    contextual,
    fixture.awaySeasonId ?? season.id,
    season.id,
    frozenAt,
    tuning.v3,
    base.pregameForfeit,
  );
  return {
    ...base,
    ...(awardClocks.length && { awardClocks }),
    readiness: { policyVersion: 1, players: readiness },
    fixture: prepared,
    analysis: { away: awayInput.analysis, home: homeInput.analysis },
    tuningProfile,
    engine: season.engine,
    scorerVersion: season.scorerVersion,
  };
}

function withOppositionReports(
  db: DatabaseSync,
  game: import('#models/exhibition').ExhibitionFixture,
  awaySeason: string,
  homeSeason: string,
  cutoff: number,
  tuning: SimulationTuning['v3'],
  forfeit: import('#models/game-result').GameForfeit | undefined,
) {
  if (!tuning?.defensiveAlignment || forfeit) return game;
  return {
    ...game,
    oppositionReports: {
      away: freezeOppositionReport(db, game.away, awaySeason, cutoff, game.home),
      home: freezeOppositionReport(db, game.home, homeSeason, cutoff, game.away),
    },
  };
}

function frozenDifferentiationPolicy(tuning: SimulationTuning['v3']) {
  return {
    ...differentiationPolicy,
    ...(tuning?.newQuirks && { newQuirks: tuning.newQuirks }),
    ...(tuning?.doldrums && { doldrums: tuning.doldrums }),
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
  forfeit?: import('#models/game-result').GameForfeit,
) {
  if (forfeit) return game;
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
  enhanced = true,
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
    ...(park.wallHeights && { wallHeights: { ...park.wallHeights } }),
    ...(enhanced && park.layout && { layout: structuredClone(park.layout) }),
    ...(enhanced && park.surface && { surface: { ...park.surface } }),
    ...(park.groundRules && { groundRules: park.groundRules.map((rule) => ({ ...rule })) }),
    quirks: [
      ...park.quirks.map((quirk) => ({ ...quirk })),
      ...(!enhanced && park.layout?.legacyLumpy
        ? [{ key: 'lumpyGrass' as const, strength: 1 }]
        : []),
    ],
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
  differentiationTuning?: SimulationTuning['v3'],
) {
  const clubId = roster.team.id;
  const active = engine >= 5;
  if (active) roster = { ...roster, injuredList: readInjuredList(database, clubId) };
  const workload = lineupPolicy
    ? recentLineupWorkload(database, clubId, seasonId, scheduledAt, Boolean(strategyEnabled))
    : undefined;
  const observations = readClubAnalysis(database, clubId, seasonId, workload);
  const assignment = effectiveManager(database, seasonId, clubId);
  const manager = assignment.manager;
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
  const gameTeam = {
    ...managedTeam,
    manager,
    ...(assignment.kind === 'coach' && manager && { actingCoachId: manager.id }),
  };
  const frozen = freezeRoster(
    database,
    { ...roster, team: gameTeam },
    observations,
    seed,
    switches,
    composedPolicy,
    differentiationTuning,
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
  tuning?: SimulationTuning['v3'],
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
    tuning?.newQuirks,
    tuning?.doldrums,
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

function availableRoster(database: DatabaseSync, teamId: string, suspended?: ReadonlySet<string>) {
  const roster = readTeamRoster(database, teamId);
  if (!roster) return roster;
  const held = pendingExpiryPlayers(database, teamId);
  const available = ({ id }: { id: string }) => !held.has(id) && !suspended?.has(id);
  return {
    ...roster,
    lineup: roster.lineup.filter(available),
    bench: roster.bench.filter(available),
    rotation: roster.rotation.filter(available),
    bullpen: roster.bullpen.filter(available),
  };
}
