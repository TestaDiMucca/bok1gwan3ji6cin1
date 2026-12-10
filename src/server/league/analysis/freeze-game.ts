import { prepareManagerStrategy } from '#server/league/managers/strategy/repository';
import { projectRoster, type FrozenReadiness } from '#server/players/readiness/repository';
import type { ExhibitionTeam, Player } from '#models/exhibition';
import { differentiationPolicy } from '#data/differentiation/policy';
import { readClubAnalysis, freezeClubAnalysis, clubPlayers } from '#server/league/analysis/pregame';
import { readSeasonManager } from '#server/league/managers/assignments';
import { managerPersonalityTuning } from '#data/simulation/managers/personalities';
import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import { tuningForNewGame } from '#data/simulation/season-engine';
import { randomFor } from '#helpers/generation/selection';
import type { SimulationTuning } from '#simulation/models/tuning';
import type { LineupPolicy } from '#simulation/models/lineup-policy';
import { leagueGameInputs } from '#server/league/game/game-inputs';
import { teamGameNumber } from '#server/league/scheduling/schedule-repository';
import { readInjuredList } from '#server/league/workload/injured-list';
import { recentPitching } from '#server/league/workload/recent-pitching';
import { pitcherBattingExperience } from '#server/league/game/pitcher-batting-experience';
import { recentLineupWorkload } from '#server/league/workload/lineup-workload';
import { readRotationWorkload } from '#server/league/workload/rotation-workload';
import type { DatabaseSync } from 'node:sqlite';
import type { DifferentiationSwitches } from '#models/differentiation';
import type { GamePhase, LeagueRules } from '#models/league/league';
import type { FrozenGame } from '#server/games/playback';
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
  if (database.isTransaction) return freezeInputs(...args);
  database.exec('BEGIN DEFERRED');
  try {
    const frozen = freezeInputs(...args);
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
): FrozenGame {
  const season = seasons.get(fixture.seasonId);
  const away = readTeamRoster(database, fixture.awayId);
  const home = readTeamRoster(database, fixture.homeId);
  if (!season || !away || !home) throw new Error(`Missing season or roster for ${fixture.id}.`);
  const tuningProfile = tuningOverride ?? tuningForNewGame(season.engine, season.tuningProfile);
  const tuning: SimulationTuning = leagueTuningProfiles[tuningProfile];
  const switches = differentiation ?? tuning.differentiation ?? { modifiers: false, quirks: false };
  const lineupPolicy = season.engine >= 7 ? tuning.lineup : undefined;
  const scheduledAt = season.mode === 'real-time' ? (fixture.scheduledAt ?? undefined) : undefined;
  const seed = Math.floor(randomFor(season.seed, fixture.id)() * 2 ** 32);
  const readiness: Record<string, FrozenReadiness['players'][string]> = {};
  const inputs = (roster: typeof away, seasonId: string) =>
    freezeClub(
      database,
      projectRoster(database, roster, seasonId, readiness),
      seasonId,
      slate,
      season.engine,
      lineupPolicy,
      scheduledAt,
      season.engine >= 7 ? switches : { modifiers: false, quirks: false },
      seed,
      tuning.managerStrategy,
    );
  const awayInput = inputs(away, fixture.awaySeasonId ?? season.id);
  const homeInput = inputs(home, season.id);
  const base = leagueGameInputs({
    away: awayInput,
    home: homeInput,
    seed,
    phase: fixture.phase,
    rules: JSON.parse(season.rules) as LeagueRules,
    tuningProfile,
    engine: season.engine,
    lineupPolicy,
    utilityEnabled: Boolean(
      tuning.v3?.extendedQuirks?.superUtilityFieldingPenalty && switches.quirks,
    ),
  });
  if (season.engine < 7)
    return {
      ...base,
      readiness: { policyVersion: 1, players: readiness },
      tuningProfile,
      engine: season.engine,
      scorerVersion: season.scorerVersion,
    };
  return {
    ...base,
    readiness: { policyVersion: 1, players: readiness },
    fixture: { ...base.fixture, differentiation: switches, differentiationPolicy },
    analysis: { away: awayInput.analysis, home: homeInput.analysis },
    tuningProfile,
    engine: season.engine,
    scorerVersion: season.scorerVersion,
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
) {
  const clubId = roster.team.id;
  const active = engine >= 5;
  if (active) roster = { ...roster, injuredList: readInjuredList(database, clubId) };
  const workload = lineupPolicy
    ? recentLineupWorkload(database, clubId, seasonId, scheduledAt, Boolean(strategyEnabled))
    : undefined;
  const observations = readClubAnalysis(database, clubId, seasonId, workload);
  const manager = readSeasonManager(database, seasonId, clubId);
  const managedTeam = {
    ...roster.team,
    ...(manager ? {} : { managerAbsent: true }),
    ...intentionalManager(engine, manager),
    managerQuirks: switches.quirks ? manager?.quirks : undefined,
    managerPersonalityPolicy: managerPersonalityTuning,
    managerPitchingResearch: Object.fromEntries(
      Object.entries(observations.samples).filter(([, sample]) => sample.role === 'pitcher'),
    ),
    managerResearch: workload ? Object.fromEntries(workload.seasonBatting) : undefined,
  };
  const frozen = freezeRoster(
    database,
    { ...roster, team: managedTeam },
    observations,
    seed,
    switches,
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
  );
  applyRecommendations(workload, analysis.recommendations, lineupPolicy);
  return {
    analysis,
    roster,
    gameNumber: teamGameNumber(database, seasonId, slate, clubId),
    ...(active && { recentPitches: recentPitching(database, clubId) }),
    ...(engine >= 7 && {
      pitcherBatting: pitcherBattingExperience(database, clubId),
      nonDhHome:
        (
          JSON.parse(
            readSeason(database, roster.team.leagueId)?.rules ?? '{}',
          ) as Partial<LeagueRules>
        ).designatedHitter === false,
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
  const frozen = freezeClubAnalysis(db, pool, { ...observations, samples }, seed, switches);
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
