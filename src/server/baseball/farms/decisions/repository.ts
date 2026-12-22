import { farmDecisionPolicy, farmRosterPolicy } from '#data/farm-policy';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import type { FarmDecision, FarmDecisionOption } from './evaluator.ts';
import { evaluateFarmDecision } from './evaluator.ts';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { assignmentGameContext } from '#server/baseball/farms/assignments/game-context';
import { swapFarmPlayers } from '#server/baseball/farms/assignments/movements';
import { farmRosterMoveProblem } from '#server/baseball/farms/assignments/legality';
import {
  performanceAverages,
  recordedMetric,
  recordedPlayerPerformance,
} from '#server/baseball/farms/evidence/performance';
import { projectedRoleRating } from '#server/baseball/farms/evidence/projection';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';
import { battingValue } from '#simulation/decisions/managers/manager';
import { pitcherProjection } from '#simulation/decisions/managers/strategy/rotation/evidence';
import type { LineupPlayer, Position } from '#models/exhibition';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { rotationStrategyTuning } from '#data/simulation/managers/strategy';
import { projectPlayerSkills } from '#server/baseball/players/time/projection';
import { readReadiness } from '#server/baseball/players/readiness/repository';
import { localDate } from '#server/baseball/simulation/scrub/runtime/slots';
import { callupInactiveReserve } from './reserve-callups.ts';
import { callupVacantFarm } from './vacant-callups.ts';
import { decisionParticipants } from './participants.ts';
import { clubDecisionPreferences, readDecisionControl, optionSignals } from './evidence.ts';
import type { ExhibitionFixture } from '#models/exhibition';
import type { GameResult, TeamBoxScore } from '#models/game-result';
import type { DatabaseSync } from 'node:sqlite';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';

interface RosterPlayer {
  id: string;
  role: 'batter' | 'pitcher';
  revision: number;
  slot: number;
  retired: number;
  profile: string;
}

interface Performance {
  sample: number;
  valueAboveAverage: number | null;
  battingPA: number | null;
  starts: number | null;
  appearances: number | null;
  twoWayValueAboveAverage: number | null;
}

interface CompletedTeamGame {
  ordinal: number;
  countsStats: number;
  seasonId: string;
}

export function applyFarmDecision(
  db: DatabaseSync,
  sourceGameId: string,
  now: number,
  phase: 'prepare' | 'final' = 'final',
) {
  if (!db.isTransaction) throw new Error('Farm decisions require a writer transaction.');
  const sides = db
    .prepare('SELECT home_team_id AS home,away_team_id AS away FROM scheduled_games WHERE id=?')
    .get(sourceGameId) as { home: string; away: string } | undefined;
  if (!sides) return;
  const links = db
    .prepare(
      'SELECT parent_team_id AS parent,farm_team_id AS farm FROM club_farm_links WHERE active=1',
    )
    .all() as { parent: string; farm: string }[];
  const parentByFarm = new Map(links.map(({ parent, farm }) => [farm, parent]));
  const childByParent = new Map(links.map(({ parent, farm }) => [parent, farm]));
  const roots = new Set<string>();
  for (const { parent, farm } of links) {
    if (![sides.home, sides.away].includes(parent) && ![sides.home, sides.away].includes(farm))
      continue;
    let root = parent;
    while (parentByFarm.has(root)) root = parentByFarm.get(root)!;
    roots.add(root);
  }
  for (const root of roots) {
    const alreadyMoved = db
      .prepare(
        "SELECT 1 FROM farm_decision_receipts WHERE parent_team_id=? AND source_game_id=? AND phase=? AND outcome='moved'",
      )
      .get(root, sourceGameId, phase);
    if (alreadyMoved) continue;
    const organizationTeams = [root];
    let parent = root;
    while (childByParent.has(parent)) {
      const farm = childByParent.get(parent)!;
      organizationTeams.push(farm);
      parent = farm;
    }
    const organizationLinks = organizationTeams.flatMap((parent, index) =>
      organizationTeams.slice(index + 1).map((farm) => ({ parent, farm })),
    );
    const injuryOnly = organizationTeams.some((teamId) => readInjuredList(db, teamId).length > 0);
    if (
      !hasLiveOrganizationGame(db, organizationTeams) &&
      callupInactiveReserve(db, root, sourceGameId, phase, now, (team, player) =>
        farmStarterRested(db, team, player, now),
      )
    )
      continue;
    for (const link of organizationLinks) {
      const outcome = runOrganizationDecision(
        db,
        link.parent,
        link.farm,
        sourceGameId,
        now,
        phase,
        organizationTeams,
        injuryOnly,
      );
      if (outcome !== 'unchanged') break;
    }
  }
}

function runOrganizationDecision(
  db: DatabaseSync,
  parentTeamId: string,
  farmTeamId: string,
  sourceGameId: string,
  now: number,
  phase: 'prepare' | 'final',
  organizationTeams: readonly string[],
  injuryOnly: boolean,
) {
  const previous = readDecisionReceipt(db, parentTeamId, farmTeamId, sourceGameId, phase);
  if (previous) return previous;
  if (hasLiveOrganizationGame(db, organizationTeams)) return 'deferred';
  if (
    callupVacantFarm(
      db,
      parentTeamId,
      farmTeamId,
      sourceGameId,
      phase,
      now,
      injuryOnly,
      (team, player) => farmStarterRested(db, team, player, now),
      (player) => effectiveRoleRating(db, player),
    )
  )
    return 'moved';

  const cutoff = decisionEvidenceCutoff(db, parentTeamId, farmTeamId);
  const root = organizationTeams[0];
  const { state, clock, previousMeritAt, cooldownComplete } = readDecisionControl(
    db,
    organizationTeams,
    parentTeamId,
    farmTeamId,
    now,
  );
  const options = decisionOptions(db, parentTeamId, farmTeamId, now, cutoff, sourceGameId);
  const decision = evaluateFarmDecision({
    cutoff,
    previousCutoff: state?.cutoff ?? null,
    previousMeritAt,
    now,
    injuryOnly,
    cooldownComplete,
    ...clubDecisionPreferences(db, root, seasonForTeam(db, root, farmYear(db, now))),
    options,
  });
  if (decision) {
    const problem = farmRosterMoveProblem(
      db,
      [
        {
          playerId: decision.parentPlayerId,
          fromTeamId: parentTeamId,
          toTeamId: farmTeamId,
          slot: decision.farmSlot,
        },
        {
          playerId: decision.farmPlayerId,
          fromTeamId: farmTeamId,
          toTeamId: parentTeamId,
          slot: decision.parentSlot,
        },
      ],
      now,
    );
    if (problem) {
      db.prepare(
        `INSERT INTO farm_decision_receipts(parent_team_id,source_game_id,phase,cutoff,outcome,completed_at,payload)
         VALUES(?,?,?,?,'unchanged',?,?) ON CONFLICT(parent_team_id,source_game_id,phase)
         DO UPDATE SET cutoff=excluded.cutoff,payload=excluded.payload`,
      ).run(
        parentTeamId,
        sourceGameId,
        phase,
        cutoff,
        now,
        JSON.stringify({ farmTeamId, deferredReason: problem }),
      );
      return 'unchanged';
    }
    const parent = findPlayer(options, 'parentPlayerId', decision.parentPlayerId)!;
    const farm = findPlayer(options, 'farmPlayerId', decision.farmPlayerId)!;
    const operationKey = `farm-decision:${parentTeamId}:${sourceGameId}:${phase}`;
    swapFarmPlayers(
      db,
      operationKey,
      {
        playerId: decision.parentPlayerId,
        fromTeamId: parentTeamId,
        toTeamId: farmTeamId,
        slot: decision.farmSlot,
        expectedPlayerRevision: parent.parentRevision,
        expectedFromTeamRevision: parent.parentTeamRevision,
        expectedToTeamRevision: parent.farmTeamRevision,
        reason: 'demotion',
      },
      {
        playerId: decision.farmPlayerId,
        fromTeamId: farmTeamId,
        toTeamId: parentTeamId,
        slot: decision.parentSlot,
        expectedPlayerRevision: farm.farmRevision,
        expectedFromTeamRevision: parent.farmTeamRevision,
        expectedToTeamRevision: parent.parentTeamRevision,
        reason: 'callup',
      },
      now,
    );
  }
  const updateCutoff = shouldAdvanceCutoff(cutoff, state, decision?.kind, cooldownComplete);
  db.prepare(
    `INSERT INTO farm_decision_state(parent_team_id,farm_team_id,last_cutoff,last_merit_at,last_merit_game_count,revision)
     VALUES(?,?,?,?,?,1) ON CONFLICT(parent_team_id,farm_team_id) DO UPDATE SET
       last_cutoff=coalesce(excluded.last_cutoff,last_cutoff),
       last_merit_at=coalesce(excluded.last_merit_at,last_merit_at),
       last_merit_game_count=coalesce(excluded.last_merit_game_count,last_merit_game_count),revision=revision+1`,
  ).run(
    parentTeamId,
    farmTeamId,
    updateCutoff ? cutoff : null,
    decision?.kind === 'merit' || decision?.kind === 'opportunity' ? now : null,
    decision?.kind === 'merit' || decision?.kind === 'opportunity' ? clock.games : null,
  );
  const outcome = decision ? 'moved' : 'unchanged';
  db.prepare(
    `INSERT INTO farm_decision_receipts(parent_team_id,source_game_id,phase,cutoff,outcome,completed_at,payload)
     VALUES(?,?,?,?,?,?,?) ON CONFLICT(parent_team_id,source_game_id,phase)
     DO UPDATE SET cutoff=excluded.cutoff,outcome=excluded.outcome,payload=excluded.payload`,
  ).run(
    parentTeamId,
    sourceGameId,
    phase,
    cutoff,
    outcome,
    now,
    JSON.stringify({ ...decision, farmTeamId }),
  );
  return decision ? 'moved' : 'unchanged';
}

function readDecisionReceipt(
  db: DatabaseSync,
  parentTeamId: string,
  farmTeamId: string,
  sourceGameId: string,
  phase: 'prepare' | 'final',
) {
  const receipt = db
    .prepare(
      'SELECT outcome,payload FROM farm_decision_receipts WHERE parent_team_id=? AND source_game_id=? AND phase=?',
    )
    .get(parentTeamId, sourceGameId, phase);
  if (!receipt) return undefined;
  const prior = JSON.parse(String(receipt.payload)) as { farmTeamId?: string } | null;
  if (receipt.outcome !== 'moved' && prior?.farmTeamId && prior.farmTeamId !== farmTeamId)
    return undefined;
  return receipt.outcome as 'moved' | 'unchanged';
}

function hasLiveOrganizationGame(db: DatabaseSync, teamIds: readonly string[]) {
  return hasFrozenRoster(db, teamIds);
}

function shouldAdvanceCutoff(
  cutoff: string | null,
  state: { cutoff: string | null } | undefined,
  kind: FarmDecision['kind'] | undefined,
  cooldownComplete: boolean,
) {
  return Boolean(
    cutoff &&
    (!state?.cutoff || cutoff !== state.cutoff) &&
    (kind === 'callup' || cooldownComplete),
  );
}

function decisionOptions(
  db: DatabaseSync,
  parentTeamId: string,
  farmTeamId: string,
  now: number,
  cutoff: string | null,
  sourceGameId: string,
): (FarmDecisionOption & {
  parentRevision: number;
  parentTeamRevision: number;
  farmRevision: number;
  farmTeamRevision: number;
})[] {
  const parentTeamRevision = Number(
    db.prepare('SELECT revision FROM teams WHERE id=?').get(parentTeamId)?.revision,
  );
  const farmTeamRevision = Number(
    db.prepare('SELECT revision FROM teams WHERE id=?').get(farmTeamId)?.revision,
  );
  const parent = roster(db, parentTeamId);
  const farm = roster(db, farmTeamId);
  if (!parent.length || !farm.length) return [];
  const year = farmYear(db, now);
  const parentSeason = seasonForTeam(db, parentTeamId, year);
  const farmSeason = seasonForTeam(db, farmTeamId, year);
  const parentAverage = leagueAverage(db, parentSeason);
  const farmAverage = leagueAverage(db, farmSeason);
  const parentStats = performanceMap(db, parentTeamId, parentSeason, parentAverage);
  const farmStats = performanceMap(db, farmTeamId, farmSeason, farmAverage);
  const { sustained, blocked } = optionSignals(db, {
    parentTeam: parentTeamId,
    farmTeam: farmTeamId,
    now,
    season: parentSeason,
    parent,
    farm,
    stats: parentStats,
  });
  const parentGameHistory = completedTeamGames(db, parentTeamId, parentSeason);
  const parentRecoveryGames = readOpportunityBoundaries(db, parentTeamId);
  const rotationTuning = pitchingTuning(db, parentSeason);
  const ratings = new Map(
    [...parent, ...farm].map((player) => [
      player.id,
      effectiveRoleRating(db, player, rotationTuning),
    ]),
  );
  const projection = (player: RosterPlayer, stats: Map<string, Performance>) => {
    const evidence = stats.get(player.id);
    return projectedRoleRating(
      player.role,
      ratings.get(player.id)!,
      evidence?.valueAboveAverage ?? null,
      evidence?.sample ?? 0,
    );
  };
  const parentProjections = new Map(
    parent.map((player) => [player.id, projection(player, parentStats)]),
  );
  const farmProjections = new Map(farm.map((player) => [player.id, projection(player, farmStats)]));
  const parentInjuries = injuryMap(db, parentTeamId);
  const farmInjuries = injuryMap(db, farmTeamId);
  const farmContext = assignmentGameContext(db, farmTeamId, now);
  const claimsToday = new Set(
    db
      .prepare(
        `SELECT player_id FROM farm_day_player_claims WHERE local_date=(
           SELECT local_date FROM farm_day_teams WHERE team_id=? AND game_id=? LIMIT 1
         )`,
      )
      .all(farmTeamId, sourceGameId)
      .map(({ player_id }) => String(player_id)),
  );
  const participants = gameParticipants(db, sourceGameId);
  const options = [] as (FarmDecisionOption & {
    parentRevision: number;
    parentTeamRevision: number;
    farmRevision: number;
    farmTeamRevision: number;
  })[];
  for (const parentPlayer of parent) {
    for (const farmPlayer of farm) {
      const parentPosition = playerPosition(parentPlayer);
      const farmPosition = playerPosition(farmPlayer);
      const farmPositionFit = positionFit(farmPlayer, parentPosition);
      const parentPositionFit = positionFit(parentPlayer, farmPosition);
      if (!compatiblePair(parentPlayer, farmPlayer, farmPositionFit, parentPositionFit)) continue;
      const injury = parentInjuries.get(parentPlayer.id);
      const farmStatsForPlayer = farmStats.get(farmPlayer.id) ?? {
        sample: 0,
        valueAboveAverage: null,
        battingPA: null,
        starts: null,
        appearances: null,
        twoWayValueAboveAverage: null,
      };
      const parentStatsForPlayer = parentStats.get(parentPlayer.id) ?? {
        sample: 0,
        valueAboveAverage: null,
        battingPA: null,
        starts: null,
        appearances: null,
        twoWayValueAboveAverage: null,
      };
      options.push({
        farmPlayerId: farmPlayer.id,
        farmSlot: farmPlayer.slot,
        farmRole: farmPlayer.role,
        farmPosition,
        farmPositionFit,
        farmHealthy:
          !farmPlayer.retired &&
          !farmInjuries.has(farmPlayer.id) &&
          !claimsToday.has(farmPlayer.id) &&
          !participants.has(farmPlayer.id),
        farmRested: !isPitcher(farmPlayer) || farmContext.rested(farmPlayer.id),
        farmProjection: farmProjections.get(farmPlayer.id)!,
        farmTwoWayValueAboveAverage: farmStatsForPlayer.twoWayValueAboveAverage,
        farmSample: farmStatsForPlayer.sample,
        farmValueAboveAverage: farmStatsForPlayer.valueAboveAverage,
        parentPlayerId: parentPlayer.id,
        parentSlot: parentPlayer.slot,
        parentRole: parentPlayer.role,
        parentPosition,
        parentPositionFit,
        parentGamesInjured: injury?.gamesRemaining ?? 0,
        parentHealthy: !parentPlayer.retired && !parentInjuries.has(parentPlayer.id),
        parentOpportunityGames: opportunityGames(
          parentPlayer.id,
          parentSeason,
          parentGameHistory,
          parentRecoveryGames,
        ),
        parentBattingPA: parentStatsForPlayer.battingPA,
        parentPitchingStarts: parentStatsForPlayer.starts,
        parentPitchingAppearances: parentStatsForPlayer.appearances,
        parentProjection: parentProjections.get(parentPlayer.id)!,
        parentTwoWayValueAboveAverage: parentStatsForPlayer.twoWayValueAboveAverage,
        parentSample: parentStatsForPlayer.sample,
        parentValueAboveAverage: parentStatsForPlayer.valueAboveAverage,
        parentSustainedUnderperformance: sustained.get(parentPlayer.id) ?? false,
        reversalBlocked: blocked.has(parentPlayer.id) || blocked.has(farmPlayer.id),
        parentRevision: parentPlayer.revision,
        parentTeamRevision,
        farmRevision: farmPlayer.revision,
        farmTeamRevision,
      });
    }
  }
  return options;
}

function compatiblePair(
  parent: RosterPlayer,
  farm: RosterPlayer,
  farmPositionFit: number,
  parentPositionFit: number,
) {
  return (
    parent.role === farm.role &&
    farmPositionFit > 0 &&
    parentPositionFit > 0 &&
    (parent.role !== 'pitcher' || parent.slot <= 5 === farm.slot <= 5)
  );
}

function positionFit(player: RosterPlayer, target: string) {
  const position = playerPosition(player);
  if (position === target) return 2;
  return player.role === 'batter' &&
    canCover(JSON.parse(player.profile) as LineupPlayer, target as Position)
    ? 1
    : 0;
}

// Medical replacements belong to their injury and cannot exchange ordinary roster slots.
function roster(db: DatabaseSync, teamId: string): RosterPlayer[] {
  return db
    .prepare(
      `SELECT p.id,p.role,p.revision,m.slot,p.retired,p.player AS profile
       FROM player_memberships m JOIN players p ON p.id=m.player_id
       WHERE m.team_id=? AND m.ended_at IS NULL
         AND m.slot<=CASE m.role WHEN 'batter' THEN ? ELSE ? END
         AND NOT EXISTS (SELECT 1 FROM medical_roster_reserves r WHERE r.player_id=p.id)
       ORDER BY m.role,m.slot,p.id`,
    )
    .all(
      teamId,
      farmRosterPolicy.targets.batter,
      farmRosterPolicy.targets.pitcher,
    ) as unknown as RosterPlayer[];
}

function playerPosition(player: RosterPlayer) {
  if (player.role === 'pitcher') return 'P';
  const profile = JSON.parse(player.profile) as { position?: string };
  return profile.position ?? '';
}

function isPitcher(player: RosterPlayer) {
  if (player.role === 'pitcher') return true;
  const profile = JSON.parse(player.profile) as { twoWay?: { role?: string } };
  return profile.twoWay?.role === 'pitcher';
}

function gameParticipants(db: DatabaseSync, gameId: string) {
  const source = db
    .prepare(
      `SELECT r.box_score AS boxScore,run.inputs,run.snapshot FROM league_game_results r
     JOIN league_game_runs run ON run.game_id=r.game_id WHERE r.game_id=?`,
    )
    .get(gameId);
  if (!source) return new Set<string>();
  const context = JSON.parse(String(source.inputs)) as {
    fixture?: ExhibitionFixture;
    engine?: number;
  };
  const snapshot = JSON.parse(String(source.snapshot)) as { result?: GameResult };
  return decisionParticipants(
    JSON.parse(String(source.boxScore)) as { away: TeamBoxScore; home: TeamBoxScore },
    { ...context, result: snapshot.result },
  );
}

function injuryMap(db: DatabaseSync, teamId: string) {
  return new Map(
    readInjuredList(db, teamId).map(({ id, gamesRemaining }) => [id, { gamesRemaining }]),
  );
}

function seasonForTeam(db: DatabaseSync, teamId: string, year: number): string | undefined {
  const league = db
    .prepare(
      `SELECT l.id,l.classification,l.competition_kind AS competitionKind FROM teams t
       JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
    )
    .get(teamId) as { id: string; classification: string; competitionKind: string } | undefined;
  if (!league) return undefined;
  if (league.competitionKind === 'farm') {
    const id = `farm-period:${league.classification}:${year}`;
    return db.prepare('SELECT id FROM seasons WHERE id=?').get(id) ? id : undefined;
  }
  return db
    .prepare(
      'SELECT id FROM seasons WHERE league_id=? AND schedule_published=1 ORDER BY number DESC LIMIT 1',
    )
    .get(league.id)?.id as string | undefined;
}

function leagueAverage(db: DatabaseSync, seasonId: string | undefined) {
  if (!seasonId) return undefined;
  const rows = db
    .prepare(
      `SELECT batting,pitching,batting_missing,pitching_missing FROM stats_player_totals WHERE season_id=? AND phase='regular'`,
    )
    .all(seasonId)
    .map((row) => ({
      batting: JSON.parse(String(row.batting)) as Record<string, number>,
      pitching: JSON.parse(String(row.pitching)) as Record<string, number>,
      battingMissing: JSON.parse(String(row.batting_missing)) as Record<string, number>,
      pitchingMissing: JSON.parse(String(row.pitching_missing)) as Record<string, number>,
    }));
  return performanceAverages(rows);
}

function performanceMap(
  db: DatabaseSync,
  teamId: string,
  seasonId: string | undefined,
  average: ReturnType<typeof leagueAverage> | undefined,
) {
  if (!seasonId || !average) return new Map<string, Performance>();
  return new Map(
    db
      .prepare(
        `SELECT s.player_id AS playerId,p.role,p.player AS profile,s.batting,s.pitching,s.batting_missing,s.pitching_missing FROM stats_player_totals s
         JOIN players p ON p.id=s.player_id WHERE s.season_id=? AND s.team_id=? AND s.phase='regular'`,
      )
      .all(seasonId, teamId)
      .map((row) => {
        const role = String(row.role) as RosterPlayer['role'];
        const batting = JSON.parse(String(row.batting)) as Record<string, number>;
        const pitching = JSON.parse(String(row.pitching)) as Record<string, number>;
        const battingMissing = JSON.parse(String(row.batting_missing)) as Record<string, number>;
        const pitchingMissing = JSON.parse(String(row.pitching_missing)) as Record<string, number>;
        const recorded = { batting, pitching, battingMissing, pitchingMissing };
        const primary = recordedPlayerPerformance(role, recorded, average);
        const profile = JSON.parse(String(row.profile)) as {
          twoWay?: { role?: RosterPlayer['role'] };
        };
        const secondRole = profile.twoWay?.role;
        const secondary = secondRole
          ? recordedPlayerPerformance(secondRole, recorded, average)
          : undefined;
        return [
          String(row.playerId),
          {
            ...primary,
            battingPA: recordedMetric(batting, battingMissing, 'pa'),
            starts: recordedMetric(pitching, pitchingMissing, 'gs'),
            appearances: recordedMetric(pitching, pitchingMissing, 'g'),
            twoWayValueAboveAverage:
              secondRole && secondary && secondary.sample >= minimumSample(secondRole)
                ? secondary.valueAboveAverage
                : null,
          },
        ];
      }),
  );
}

function minimumSample(role: RosterPlayer['role']) {
  return role === 'batter'
    ? farmDecisionPolicy.minimumBattingPA
    : farmDecisionPolicy.minimumPitchingOuts;
}

function completedTeamGames(db: DatabaseSync, teamId: string, seasonId: string | undefined) {
  if (!seasonId) return [];
  return db
    .prepare(
      `WITH history AS (SELECT row_number() OVER (ORDER BY r.completed_at,g.id) AS ordinal,r.counts_stats AS countsStats,g.phase,
         CASE WHEN g.home_team_id=? THEN g.season_id ELSE coalesce(g.away_season_id,g.season_id) END AS seasonId
       FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
       WHERE g.home_team_id=? OR g.away_team_id=?)
       SELECT ordinal,countsStats,seasonId FROM history WHERE seasonId=? AND countsStats=1 AND phase='regular'
       ORDER BY ordinal DESC LIMIT ?`,
    )
    .all(
      teamId,
      teamId,
      teamId,
      seasonId,
      farmDecisionPolicy.minimumOpportunityGames,
    ) as unknown as CompletedTeamGame[];
}

/** A recent assignment and an injury return both start a fresh opportunity window. */
export function readOpportunityBoundaries(db: DatabaseSync, teamId: string) {
  return new Map(
    db
      .prepare(
        `SELECT playerId,max(eligibleAfter) AS eligibleAfter FROM (
           SELECT player_id AS playerId,after_completed+games_out AS eligibleAfter
           FROM player_injuries WHERE club_id=?
           UNION ALL SELECT player_id AS playerId,after_completed AS eligibleAfter
           FROM player_workload_carry WHERE club_id=?
         ) GROUP BY playerId`,
      )
      .all(teamId, teamId)
      .map(({ playerId, eligibleAfter }) => [String(playerId), Number(eligibleAfter)]),
  );
}

function opportunityGames(
  playerId: string,
  seasonId: string | undefined,
  gameHistory: readonly CompletedTeamGame[],
  recoveryGames: ReadonlyMap<string, number>,
) {
  return healthyOpportunityGames(gameHistory, seasonId ?? '', recoveryGames.get(playerId));
}

export function healthyOpportunityGames(
  games: readonly CompletedTeamGame[],
  seasonId: string,
  eligibleAfter: number | undefined,
) {
  return eligibleAfter === undefined
    ? games.filter((game) => game.seasonId === seasonId && game.countsStats).length
    : games.filter(
        (game) => game.seasonId === seasonId && game.ordinal > eligibleAfter && game.countsStats,
      ).length;
}

function pitchingTuning(db: DatabaseSync, seasonId: string | undefined) {
  const profile = (
    seasonId
      ? db.prepare('SELECT tuning_profile AS tuning FROM seasons WHERE id=?').get(seasonId)?.tuning
      : currentSeasonEngine.tuningProfile
  ) as keyof typeof leagueTuningProfiles | undefined;
  const strategy = profile ? leagueTuningProfiles[profile].managerStrategy : undefined;
  return strategy && 'rotation' in strategy ? strategy.rotation : rotationStrategyTuning;
}

export function effectiveRoleRating(
  db: DatabaseSync,
  player: Pick<RosterPlayer, 'id' | 'role' | 'profile'>,
  rotation: ReturnType<typeof pitchingTuning> = rotationStrategyTuning,
) {
  const profile = projectPlayerSkills(
    db,
    JSON.parse(player.profile),
    readReadiness(db, player.id)?.readiness ?? 0,
  );
  if (player.role === 'batter') return battingValue(profile as LeagueBatter);
  return rotation ? pitcherProjection(profile as LeaguePitcher, rotation) : 0;
}

export function farmStarterRested(db: DatabaseSync, teamId: string, playerId: string, now: number) {
  return assignmentGameContext(db, teamId, now).rested(playerId);
}

function farmYear(db: DatabaseSync, now: number) {
  const zone = db.prepare('SELECT time_zone FROM farm_settings WHERE singleton=1').get()?.time_zone;
  return Number(localDate(now, typeof zone === 'string' ? zone : 'UTC').slice(0, 4));
}

function evidenceCutoff(db: DatabaseSync, farmTeamId: string) {
  const league = db
    .prepare(
      `SELECT l.competition_kind AS competitionKind FROM teams t
       JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
    )
    .get(farmTeamId);
  if (league?.competitionKind === 'farm') {
    const game = db
      .prepare(
        `SELECT d.local_date||':'||g.id AS cutoff FROM farm_day_teams d
         JOIN farm_final_receipts f ON f.game_id=d.game_id JOIN scheduled_games g ON g.id=d.game_id
         WHERE d.team_id=? ORDER BY d.local_date DESC,g.slot DESC LIMIT 1`,
      )
      .get(farmTeamId)?.cutoff;
    return typeof game === 'string' ? game : null;
  }
  const game = db
    .prepare(
      `SELECT printf('%020d',r.completed_at)||':'||g.id AS cutoff FROM scheduled_games g
       JOIN league_game_results r ON r.game_id=g.id
       WHERE g.home_team_id=? OR g.away_team_id=? ORDER BY r.completed_at DESC,g.id DESC LIMIT 1`,
    )
    .get(farmTeamId, farmTeamId)?.cutoff;
  return typeof game === 'string' ? game : null;
}

function decisionEvidenceCutoff(db: DatabaseSync, parentTeamId: string, farmTeamId: string) {
  const farm = evidenceCutoff(db, farmTeamId);
  const parent = evidenceCutoff(db, parentTeamId);
  return farm || parent ? `${farm ?? ''}|${parent ?? ''}` : null;
}

function findPlayer<T extends FarmDecisionOption>(
  options: readonly (T & {
    parentRevision: number;
    parentTeamRevision: number;
    farmRevision: number;
    farmTeamRevision: number;
  })[],
  key: 'parentPlayerId' | 'farmPlayerId',
  id: string,
) {
  return options.find((option) => option[key] === id)!;
}
