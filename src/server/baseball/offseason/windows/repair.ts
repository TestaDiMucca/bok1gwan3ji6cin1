import { destinationEcosystem, setPlayerEcosystems } from '#server/baseball/players/ecosystems';
import type { DatabaseSync } from 'node:sqlite';
import { recordMarketActivity } from '#server/baseball/offseason/pool/report';
import type { LeagueClass } from '#models/league/classification';
import type { FarmMoveInput } from '#models/farms';
import type { Position } from '#models/exhibition';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { farmRosterPolicy } from '#data/farm-policy';
import { generateDraftPlayer } from '#server/world/seeding/players/roster';
import {
  defaultMeasurements,
  fillPortraitDefaults,
} from '#server/application/management/portraits';
import { refreshPlayerDirectoryKeys } from '#server/baseball/players/directory-index';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { assignContractPlayer } from '#server/baseball/offseason/finance/operations';
import { assignFarmPlayer } from '#server/baseball/farms/assignments/movements';
import { farmCallupCandidates } from '#server/baseball/farms/assignments/callups';
import { unavailableClubPlayers } from '#server/baseball/discipline/unavailable';
import { ManagementError } from '#errors/custom-errors';
import { budgetForClubSeason } from '#server/baseball/offseason/finance/funding';
import { readFrontOfficePolicy } from '#server/baseball/offseason/windows/repository';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { minimumRosterRepairOverrun } from '#server/baseball/offseason/finance/ledger';
import {
  medicalReserveCount,
  registerMedicalReserve,
} from '#server/baseball/players/medical-reserves';
import { readTeamRoster } from '#server/baseball/league/repository';
import { startingCard } from '#server/baseball/league/game/starting-card';
import { assignmentGameContext } from '#server/baseball/farms/assignments/game-context';
import { StartingCardUnavailable } from '#errors/custom-errors';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';
import { isSecondChanceEligible } from '#server/baseball/offseason/front-office/experience';
import { firstOpenRosterSlot } from '#server/baseball/players/roster-slots';
import { unsignedRepairCandidates } from './unsigned-repair.ts';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';
import { withTrainedPositions } from '#simulation/rules/substitutions/position-eligibility';
import type { LineupPlayer } from '#models/exhibition';

type Role = 'batter' | 'pitcher';
type RepairPolicyException = 'annual-salary-cap' | 'second-chances';
type RepairDeficit = {
  role: Role;
  count: number;
  slot: number;
  revision: number;
  position?: Position;
  injuredPlayerId?: string;
};
const battingPositions: readonly Position[] = ['C', 'SS', 'CF', '2B', '3B', '1B', 'LF', 'RF'];
export const legacyRepairPolicyBlocks = [
  'Stingy policy blocks this minimum-salary repair.',
  'Second Chances requires a Journeyman replacement.',
] as const;

export function needsInSeasonRepair(db: DatabaseSync, teamId: string, now: number) {
  return Boolean(rosterDeficit(db, teamId, now)?.injuredPlayerId);
}

/** Use the same deficit and signing rules after a live-season injury. */
export function repairInSeasonRoster(
  db: DatabaseSync,
  teamId: string,
  employerId: string,
  now: number,
) {
  if (hasFrozenRoster(db, [teamId, employerId])) return 'unavailable';
  const season = db
    .prepare(
      `SELECT s.id FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id
     WHERE sc.team_id=? AND s.schedule_published=1 ORDER BY s.number DESC LIMIT 1`,
    )
    .get(employerId);
  if (!season) return 'unavailable';
  const deficit = rosterDeficit(db, teamId, now);
  if (!deficit?.injuredPlayerId) return 'unavailable';
  if (callupFarmPlayer(db, teamId, deficit, String(season.id), now, employerId)) return 'signed';
  return signUnsignedRepair(db, teamId, employerId, deficit, String(season.id), now);
}

/** Performs one retry-safe callup or replacement for one club per writer turn. */
export function repairNextRoster(db: DatabaseSync, now: number, targetSeasonId?: string): boolean {
  db.prepare(
    `UPDATE offseason_windows SET blocked_reason=NULL,revision=revision+1
     WHERE phase='repair' AND paused=0 AND blocked_reason IN (?,?) AND (? IS NULL OR season_id=?)`,
  ).run(...legacyRepairPolicyBlocks, targetSeasonId ?? null, targetSeasonId ?? null);
  const windows = db
    .prepare(
      `SELECT w.season_id AS seasonId,w.league_id AS leagueId,w.revision,s.seed
    FROM offseason_windows w JOIN seasons s ON s.id=w.season_id
    WHERE w.phase='repair' AND w.paused=0 AND w.blocked_reason IS NULL
      AND (? IS NULL OR w.season_id=?) ORDER BY w.season_id`,
    )
    .all(targetSeasonId ?? null, targetSeasonId ?? null) as Array<{
    seasonId: string;
    leagueId: string;
    revision: number;
    seed: number;
  }>;
  if (!windows.length) return false;
  const clubs = windows.flatMap((season) =>
    db
      .prepare(
        `SELECT sc.team_id AS teamId FROM season_clubs sc JOIN club_budgets b ON b.team_id=sc.team_id
        WHERE sc.season_id=? AND b.closed_reason IS NULL ORDER BY sc.team_id`,
      )
      .all(season.seasonId)
      .flatMap(({ teamId }) => {
        const employerTeamId = String(teamId);
        const assignedFarms = db
          .prepare(
            `SELECT farm_team_id AS teamId FROM club_farm_links
             WHERE parent_team_id=? AND kind='automatic' AND active=1 ORDER BY farm_team_id`,
          )
          .all(employerTeamId)
          .map(({ teamId: assignedTeamId }) => ({
            ...season,
            teamId: String(assignedTeamId),
            employerTeamId,
          }));
        return [{ ...season, teamId: employerTeamId, employerTeamId }, ...assignedFarms];
      }),
  );
  const needsRepair = clubs
    .map((club) => ({ ...club, deficit: rosterDeficit(db, club.teamId, now) }))
    .filter((club) => club.deficit);
  if (!needsRepair.length) {
    for (const season of windows)
      db.prepare(
        "UPDATE offseason_windows SET phase='ready',blocked_reason=NULL,revision=revision+1 WHERE season_id=? AND phase='repair'",
      ).run(season.seasonId);
    return true;
  }
  const available = needsRepair.filter(
    ({ teamId, employerTeamId }) => !repairClubBusy(db, teamId, employerTeamId),
  );
  if (!available.length) return false;

  const cursorValue = db
    .prepare('SELECT repair_cursor AS cursor FROM offseason_clock WHERE id=1')
    .get()?.cursor;
  const cursor = cursorValue ? (JSON.parse(String(cursorValue)) as [string, string]) : undefined;
  const afterCursor = cursor
    ? available.findIndex(
        ({ seasonId, teamId }) =>
          seasonId > cursor[0] || (seasonId === cursor[0] && teamId > cursor[1]),
      )
    : 0;
  const selected = available[afterCursor < 0 ? 0 : afterCursor];
  const { seasonId, teamId, employerTeamId, deficit } = selected;
  db.prepare('UPDATE offseason_clock SET repair_cursor=? WHERE id=1').run(
    JSON.stringify([seasonId, teamId]),
  );
  if (callupFarmPlayer(db, teamId, deficit!, seasonId, now, employerTeamId)) return true;
  const unsigned = signUnsignedRepair(db, teamId, employerTeamId, deficit!, seasonId, now);
  if (unsigned !== 'exhausted') return true;
  const created = createMinimumReplacement(db, teamId, employerTeamId, deficit!, selected, now);
  if (created === true) return true;
  const reason = created;
  writeRepairReceipt(
    db,
    `${repairOperationKey(seasonId, teamId, deficit!)}/blocked/${selected.revision}`,
    seasonId,
    teamId,
    deficit!,
    'blocked',
    null,
    0,
    now,
    employerTeamId,
    repairOperationKey(seasonId, teamId, deficit!),
    reason,
  );
  db.prepare(
    "UPDATE offseason_windows SET blocked_reason=?,revision=revision+1 WHERE season_id=? AND phase='repair'",
  ).run(reason, seasonId);
  return true;
}

function repairClubBusy(db: DatabaseSync, assigned: string, employer: string) {
  return hasFrozenRoster(db, [assigned, employer]);
}

function rosterDeficit(db: DatabaseSync, teamId: string, now: number): RepairDeficit | undefined {
  const counts = new Map(
    db
      .prepare(
        `SELECT p.role,count(*) AS count FROM players p JOIN player_memberships m ON m.player_id=p.id
      WHERE m.team_id=? AND m.ended_at IS NULL AND p.retired=0 GROUP BY p.role`,
      )
      .all(teamId)
      .map(({ role, count }) => [String(role), Number(count)]),
  );
  for (const role of ['batter', 'pitcher'] as const) {
    const total = counts.get(role) ?? 0;
    const target = initialFinancialPolicy.rosterTargets[role];
    if (total < target)
      return {
        role,
        count: total,
        slot: firstOpenSlot(db, teamId, role),
        revision: Number(db.prepare('SELECT revision FROM teams WHERE id=?').get(teamId)?.revision),
      };
  }
  if (hasPlayableCard(db, teamId, now)) return undefined;
  return medicalDeficit(db, teamId, counts);
}

function medicalDeficit(
  db: DatabaseSync,
  teamId: string,
  counts: ReadonlyMap<string, number>,
): RepairDeficit | undefined {
  const injured = unavailableClubPlayers(db, teamId)
    .map(({ id }) => {
      const player = db
        .prepare('SELECT role,slot FROM club_roster WHERE team_id=? AND id=?')
        .get(teamId, id);
      return { id, role: player?.role as Role | undefined, slot: Number(player?.slot) };
    })
    .filter((player): player is { id: string; role: Role; slot: number } => Boolean(player.role))
    .sort((a, b) => a.slot - b.slot || a.id.localeCompare(b.id));
  const unavailable = new Set(injured.map(({ id }) => id));
  const roster = readTeamRoster(db, teamId);
  const role: Role =
    roster && [...roster.rotation, ...roster.bullpen].some(({ id }) => !unavailable.has(id))
      ? 'batter'
      : 'pitcher';
  {
    const total = counts.get(role) ?? 0;
    const injuredForRole = injured.filter((player) => player.role === role);
    const used = new Set(
      db
        .prepare('SELECT injured_player_id FROM medical_roster_reserves WHERE team_id=? AND role=?')
        .all(teamId, role)
        .map(({ injured_player_id }) => String(injured_player_id)),
    );
    const position =
      role === 'batter' && roster
        ? battingPositions.find(
            (position) =>
              ![...roster.lineup, ...roster.bench].some(
                (player) => !unavailable.has(player.id) && canCover(player, position),
              ),
          )
        : undefined;
    const uncovered =
      injuredForRole.find(
        ({ id }) => !used.has(id) && (!position || injuredPosition(db, id) === position),
      ) ?? injuredForRole.find(({ id }) => !used.has(id));
    if (uncovered)
      return {
        role,
        count: total,
        injuredPlayerId: uncovered.id,
        position,
        slot: firstOpenSlot(db, teamId, role, true),
        revision: Number(db.prepare('SELECT revision FROM teams WHERE id=?').get(teamId)?.revision),
      };
  }
  return undefined;
}

function callupFarmPlayer(
  db: DatabaseSync,
  parent: string,
  deficit: RepairDeficit,
  seasonId: string,
  now: number,
  employerTeamId = parent,
) {
  const candidates = farmCallupCandidates(db, parent, deficit.role, deficit.slot, now, (teamId) =>
    canDonateRepairPlayer(db, teamId, deficit.role, seasonId),
  );
  const slot = deficit.slot;
  for (const player of candidates) {
    if (deficit.role === 'batter' && (deficit.position || slot <= 9 || deficit.injuredPlayerId)) {
      const position =
        deficit.position ??
        (deficit.injuredPlayerId
          ? injuredPosition(db, deficit.injuredPlayerId)
          : missingPosition(db, parent));
      const row = db.prepare('SELECT player FROM players WHERE id=?').get(player.playerId)!;
      if (
        position &&
        !canCover(withTrainedPositions(JSON.parse(String(row.player)) as LineupPlayer), position)
      )
        continue;
    }
    const operationKey = repairOperationKey(seasonId, parent, deficit);
    const move: FarmMoveInput = {
      operationKey: `${operationKey}/${player.playerId}`,
      playerId: player.playerId,
      fromTeamId: player.fromTeamId,
      toTeamId: parent,
      slot,
      expectedPlayerRevision: player.expectedPlayerRevision,
      expectedFromTeamRevision: player.expectedFromTeamRevision,
      expectedToTeamRevision: player.expectedToTeamRevision,
      reason: 'repair',
    };
    db.exec('SAVEPOINT repair_callup');
    try {
      if (deficit.injuredPlayerId) {
        writeRepairReceipt(
          db,
          operationKey,
          seasonId,
          parent,
          deficit,
          'callup',
          player.playerId,
          0,
          now,
          employerTeamId,
          operationKey,
          undefined,
          slot,
        );
        registerMedicalReserve(db, {
          playerId: player.playerId,
          teamId: parent,
          role: deficit.role,
          injuredPlayerId: deficit.injuredPlayerId,
          operationKey,
          now,
        });
      }
      assignFarmPlayer(db, move, now);
      if (!deficit.injuredPlayerId)
        writeRepairReceipt(
          db,
          operationKey,
          seasonId,
          parent,
          deficit,
          'callup',
          player.playerId,
          0,
          now,
          employerTeamId,
        );
      db.exec('RELEASE repair_callup');
      return true;
    } catch (error) {
      db.exec('ROLLBACK TO repair_callup; RELEASE repair_callup');
      if (error instanceof ManagementError) continue;
      throw error;
    }
  }
  return false;
}

/** A restored club cannot give the same deficit back to the next club in the repair pass. */
function canDonateRepairPlayer(db: DatabaseSync, teamId: string, role: Role, seasonId: string) {
  if (
    db
      .prepare(
        "SELECT 1 FROM club_farm_links WHERE farm_team_id=? AND kind='automatic' AND active=0",
      )
      .get(teamId)
  )
    return true;
  const count = Number(
    db
      .prepare('SELECT count(*) AS n FROM club_roster WHERE team_id=? AND role=? AND retired=0')
      .get(teamId, role)?.n ?? 0,
  );
  return (
    count > farmRosterPolicy.targets[role] ||
    !db
      .prepare(
        `SELECT 1 FROM offseason_repair_receipts WHERE season_id=? AND team_id=? AND role=?
     AND outcome IN ('callup','signed','generated') LIMIT 1`,
      )
      .get(seasonId, teamId, role)
  );
}

function signUnsignedRepair(
  db: DatabaseSync,
  teamId: string,
  employerId: string,
  deficit: RepairDeficit,
  seasonId: string,
  now: number,
) {
  const position =
    deficit.role === 'batter' && (deficit.slot <= 9 || deficit.injuredPlayerId)
      ? (deficit.position ??
        (deficit.injuredPlayerId
          ? injuredPosition(db, deficit.injuredPlayerId)
          : missingPosition(db, teamId)))
      : undefined;
  const key = repairOperationKey(seasonId, teamId, deficit);
  const seed = Number(db.prepare('SELECT seed FROM seasons WHERE id=?').get(seasonId)?.seed);
  const after = String(
    db.prepare('SELECT player_id FROM unsigned_repair_cursors WHERE need_key=?').get(key)
      ?.player_id ?? '',
  );
  const batch = unsignedRepairCandidates(
    db,
    teamId,
    employerId,
    deficit.role,
    deficit.slot,
    position,
    seed,
    key,
    after,
    now,
  );
  for (const candidate of batch.candidates) {
    db.exec('SAVEPOINT unsigned_roster_repair');
    try {
      const { id, salary } = candidate;
      writeRepairReceipt(
        db,
        key,
        seasonId,
        teamId,
        deficit,
        'signed',
        id,
        0,
        now,
        employerId,
        key,
        undefined,
        deficit.slot,
        [],
        salary,
      );
      if (deficit.injuredPlayerId)
        registerMedicalReserve(db, {
          playerId: id,
          teamId,
          role: deficit.role,
          injuredPlayerId: deficit.injuredPlayerId,
          operationKey: key,
          now,
        });
      assignContractPlayer(
        db,
        {
          playerId: id,
          teamId: employerId,
          assignmentTeamId: teamId,
          slot: deficit.slot,
          playerRevision: Number(
            db.prepare('SELECT revision FROM players WHERE id=?').get(id)!.revision,
          ),
          teamRevision: Number(
            db.prepare('SELECT revision FROM teams WHERE id=?').get(employerId)!.revision,
          ),
          assignmentTeamRevision: Number(
            db.prepare('SELECT revision FROM teams WHERE id=?').get(teamId)!.revision,
          ),
          operationKey: key,
          salary,
          seasons: 1,
          source: 'roster-repair',
        },
        now,
      );
      db.exec('RELEASE unsigned_roster_repair');
      db.prepare('DELETE FROM unsigned_repair_cursors WHERE need_key=?').run(key);
      return 'signed';
    } catch (error) {
      db.exec('ROLLBACK TO unsigned_roster_repair; RELEASE unsigned_roster_repair');
      if (!(error instanceof ManagementError)) throw error;
    }
  }
  if (batch.more) {
    db.prepare(
      'INSERT INTO unsigned_repair_cursors(need_key,player_id) VALUES(?,?) ON CONFLICT(need_key) DO UPDATE SET player_id=excluded.player_id',
    ).run(key, batch.cursor);
    return 'pending';
  }
  db.prepare('DELETE FROM unsigned_repair_cursors WHERE need_key=?').run(key);
  return 'exhausted';
}

function createMinimumReplacement(
  db: DatabaseSync,
  teamId: string,
  employerTeamId: string,
  deficit: RepairDeficit,
  season: { seasonId: string; seed: number },
  now: number,
) {
  const policy = readFrontOfficePolicy(db, employerTeamId).effective;
  const policyExceptions: RepairPolicyException[] = [];
  if (
    policy.annualSalaryCapRate !== null &&
    initialFinancialPolicy.minimumSalary >
      budgetForClubSeason(db, employerTeamId, signingOrdinal(db, employerTeamId)) *
        policy.annualSalaryCapRate
  )
    policyExceptions.push('annual-salary-cap');
  const slot = deficit.slot;
  const needKey = repairOperationKey(season.seasonId, teamId, deficit);
  const id = `repair-${season.seasonId}-${teamId}-${deficit.role}-${deficit.injuredPlayerId ?? slot}-${deficit.revision}`;
  const position =
    deficit.role === 'batter'
      ? (deficit.position ??
        (deficit.injuredPlayerId
          ? (injuredPosition(db, deficit.injuredPlayerId) ?? missingPosition(db, teamId))
          : missingPosition(db, teamId)))
      : undefined;
  db.exec('SAVEPOINT generated_roster_repair');
  try {
    const profile = {
      ...defaultMeasurements(id),
      ...generateDraftPlayer({
        id,
        seed: season.seed,
        role: deficit.role,
        position,
        ecosystem: destinationEcosystem(db, employerTeamId),
      }),
    };
    if (policy.requiresLowerClassExperience && !isSecondChanceEligible(profile, false)) {
      policyExceptions.push('second-chances');
    }
    fillPortraitDefaults(id, profile);
    const publicKnown = Number(
      db
        .prepare(
          `SELECT l.competition_kind FROM teams t JOIN divisions d ON d.id=t.division_id
           JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
        )
        .get(teamId)?.competition_kind === 'ordinary',
    );
    db.prepare('INSERT OR IGNORE INTO players(id,role,player,public_known) VALUES(?,?,?,?)').run(
      id,
      deficit.role,
      JSON.stringify(profile),
      publicKnown,
    );
    setPlayerEcosystems(db, id, [destinationEcosystem(db, employerTeamId)]);
    refreshPlayerDirectoryKeys(db, id, deficit.role, profile);
    const classification = db
      .prepare(
        `SELECT l.classification FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
      )
      .get(teamId)?.classification as LeagueClass;
    initializeReadiness(db, id, classification, true);
    const revision = Number(
      db.prepare('SELECT revision FROM players WHERE id=?').get(id)!.revision,
    );
    const teamRevision = Number(
      db.prepare('SELECT revision FROM teams WHERE id=?').get(employerTeamId)!.revision,
    );
    const assignmentTeamRevision = Number(
      db.prepare('SELECT revision FROM teams WHERE id=?').get(teamId)!.revision,
    );
    const key = needKey;
    const overrun = minimumRosterRepairOverrun(db, employerTeamId, id);
    writeRepairReceipt(
      db,
      key,
      season.seasonId,
      teamId,
      deficit,
      'generated',
      id,
      overrun,
      now,
      employerTeamId,
      needKey,
      policyExceptions.length
        ? `Emergency minimum-salary roster repair; policy exceptions: ${policyExceptions.join(', ')}.`
        : undefined,
      slot,
      policyExceptions,
    );
    if (deficit.injuredPlayerId)
      registerMedicalReserve(db, {
        playerId: id,
        teamId,
        role: deficit.role,
        injuredPlayerId: deficit.injuredPlayerId,
        operationKey: key,
        now,
      });
    assignContractPlayer(
      db,
      {
        playerId: id,
        teamId: employerTeamId,
        assignmentTeamId: teamId,
        slot,
        playerRevision: revision,
        teamRevision,
        assignmentTeamRevision,
        operationKey: key,
        salary: initialFinancialPolicy.minimumSalary,
        seasons: 1,
        source: 'minimum-roster-repair',
        minimumRosterRepair: true,
      },
      now,
    );
    db.exec('RELEASE generated_roster_repair');
    return true;
  } catch (error) {
    db.exec('ROLLBACK TO generated_roster_repair; RELEASE generated_roster_repair');
    if (error instanceof ManagementError) return error.message;
    throw error;
  }
}

function firstOpenSlot(db: DatabaseSync, teamId: string, role: Role, medical = false) {
  const limit =
    farmRosterPolicy.targets[role] + (medical ? medicalReserveCount(db, teamId, role) + 1 : 0);
  return firstOpenRosterSlot(db, teamId, role, limit) ?? limit;
}

function repairOperationKey(seasonId: string, teamId: string, deficit: RepairDeficit) {
  return `repair/${seasonId}/${teamId}/${deficit.role}/${deficit.injuredPlayerId ?? `coverage/${deficit.slot}`}/${deficit.revision}`;
}

function writeRepairReceipt(
  db: DatabaseSync,
  key: string,
  seasonId: string,
  teamId: string,
  deficit: RepairDeficit,
  outcome: 'callup' | 'signed' | 'generated' | 'blocked',
  playerId: string | null,
  overrun: number,
  now: number,
  employerTeamId = teamId,
  needKey = key,
  reasonOverride?: string,
  slot?: number,
  policyExceptions: readonly RepairPolicyException[] = [],
  salary = outcome === 'generated' ? initialFinancialPolicy.minimumSalary : 0,
) {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO offseason_repair_receipts
     (operation_key,need_key,season_id,team_id,employer_team_id,role,outcome,player_id,actor,reason,salary,budget_overrun,payload,completed_at)
     VALUES(?,?,?,?,?,?,?,?,'offseason-runner',?,?,?,?,?)`,
    )
    .run(
      key,
      needKey,
      seasonId,
      teamId,
      employerTeamId,
      deficit.role,
      outcome,
      playerId,
      reasonOverride ??
        (deficit.injuredPlayerId
          ? `Temporary replacement for unavailable player ${deficit.injuredPlayerId}.`
          : 'Restore legal roster coverage.'),
      salary,
      overrun,
      JSON.stringify({
        assignedClub: teamId,
        employerTeamId,
        injuredPlayerId: deficit.injuredPlayerId ?? null,
        slot: slot ?? null,
        obligationSeasons: outcome === 'generated' || outcome === 'signed' ? 1 : 0,
        budgetBuckets:
          outcome === 'generated' || outcome === 'signed'
            ? [signingOrdinal(db, employerTeamId)]
            : [],
        ...(policyExceptions.length ? { emergencyMinimumRepair: true, policyExceptions } : {}),
      }),
      now,
    );
  if (result.changes && outcome === 'generated')
    recordMarketActivity(db, seasonId, key, 'generated');
}

function injuredPosition(db: DatabaseSync, playerId: string): Position | undefined {
  const profile = db.prepare('SELECT player FROM players WHERE id=?').get(playerId)?.player;
  if (typeof profile !== 'string') return undefined;
  const position = (JSON.parse(profile) as { position?: Position }).position;
  return position && battingPositions.includes(position) ? position : undefined;
}

function hasPlayableCard(db: DatabaseSync, teamId: string, now: number) {
  const roster = readTeamRoster(db, teamId);
  if (!roster) return false;
  const context = assignmentGameContext(db, teamId, now);
  try {
    const card = startingCard(
      { ...roster, injuredList: unavailableClubPlayers(db, teamId) },
      0,
      context.dh,
      context.recent,
      context.workload,
    );
    return (
      card.lineup.length === 9 &&
      battingPositions.every((position) =>
        card.lineup.some((player) => player.position === position),
      )
    );
  } catch (error) {
    if (error instanceof StartingCardUnavailable) return false;
    throw error;
  }
}

function missingPosition(db: DatabaseSync, teamId: string): Position {
  const positions = new Set(
    db
      .prepare(
        `SELECT json_extract(p.player,'$.position') AS position FROM players p JOIN player_memberships m ON m.player_id=p.id
    WHERE m.team_id=? AND m.ended_at IS NULL AND p.retired=0 AND p.role='batter' AND m.slot<=9`,
      )
      .all(teamId)
      .map(({ position }) => String(position)),
  );
  return battingPositions.find((position) => !positions.has(position)) ?? 'DH';
}
