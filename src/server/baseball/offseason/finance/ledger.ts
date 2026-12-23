import { signingHeadline } from '#server/world/news/roster-headlines';
import type { DatabaseSync } from 'node:sqlite';
import type { Contract } from './models.ts';
import { initialFinancialPolicy as policy } from '#data/offseason/financial-policy';
import { conflict } from '#server/application/management/errors';
import { contractBuckets } from './allocation.ts';
import { signingOrdinal, creditCompletedContracts } from './ordinals.ts';
import {
  budgetForClubSeason,
  type OfferBudgetProjection,
  readOfferBudgetProjection,
} from './funding.ts';
import { unavailableClubPlayers } from '#server/baseball/discipline/unavailable';
import { recordClubMarketActivity } from '#server/baseball/offseason/pool/report';

export interface ContractTerms {
  readonly salary: number;
  readonly seasons: number;
  readonly operationKey: string;
  readonly source?: string;
  readonly offerId?: string;
  readonly minimumRosterRepair?: boolean;
  readonly contractTeamId?: string | null;
  readonly publicVisible?: boolean;
}

export function activeContract(db: DatabaseSync, playerId: string): Contract | undefined {
  return db
    .prepare(
      `SELECT id,player_id AS playerId,team_id AS teamId,salary,seasons,
    salary*seasons AS totalGuarantee,start_club_season_ordinal AS startClubSeasonOrdinal,
    status,policy_version AS policyVersion FROM player_contracts WHERE player_id=? AND status='active'`,
    )
    .get(playerId) as unknown as Contract | undefined;
}

export function committedSalaryBreakdown(db: DatabaseSync, teamId: string, ordinal: number) {
  const row = db
    .prepare(
      `SELECT
    coalesce((SELECT sum(salary) FROM player_contracts c WHERE c.team_id=? AND c.status='active'
      AND ? BETWEEN c.start_club_season_ordinal AND c.start_club_season_ordinal+c.seasons-1
      AND NOT EXISTS(SELECT 1 FROM contract_season_credits x WHERE x.contract_id=c.id AND x.club_season_ordinal=?)),0)
      +coalesce((SELECT sum(x.salary) FROM contract_transfer_salary x JOIN player_contracts c ON c.id=x.contract_id
      WHERE c.team_id=? AND x.club_season_ordinal=? AND (c.status='active' OR x.credited_season_id IS NOT NULL)),0)
    AS activeSalary,coalesce((SELECT sum(r.salary) FROM released_salary_obligations r JOIN player_contracts c ON c.id=r.contract_id
      WHERE c.team_id=? AND r.club_season_ordinal=? AND r.credited_season_id IS NULL),0)
    AS releasedSalary,coalesce((SELECT sum(salary) FROM offseason_offers WHERE team_id=? AND status='live'
      AND ? BETWEEN start_club_season_ordinal AND start_club_season_ordinal+seasons-1),0) AS reservedSalary`,
    )
    .get(teamId, ordinal, ordinal, teamId, ordinal, teamId, ordinal, teamId, ordinal)!;
  const activeSalary = Number(row.activeSalary),
    releasedSalary = Number(row.releasedSalary),
    reservedSalary = Number(row.reservedSalary);
  return {
    activeSalary,
    releasedSalary,
    reservedSalary,
    total: activeSalary + releasedSalary + reservedSalary,
  };
}

export function committedSalary(db: DatabaseSync, teamId: string, ordinal: number) {
  return committedSalaryBreakdown(db, teamId, ordinal).total;
}

export function assertAffordable(
  db: DatabaseSync,
  teamId: string,
  start: number,
  salary: number,
  seasons: number,
  incomingPlayerId?: string,
  projection?: readonly OfferBudgetProjection[],
  minimumRosterRepair = false,
) {
  const budget = db
    .prepare(
      'SELECT annual_budget,migration_exception,closed_reason FROM club_budgets WHERE team_id=?',
    )
    .get(teamId);
  if (!budget || budget.closed_reason) conflict('This club is not accepting contracts.');
  if (salary < policy.minimumSalary)
    conflict(`The minimum annual salary is ${policy.minimumSalary}.`);
  const overrun = requiredContractOverrun(
    db,
    teamId,
    start,
    salary,
    seasons,
    incomingPlayerId,
    projection,
  );
  if (!overrun) return 0;
  if (!minimumRosterRepair || salary !== policy.minimumSalary || seasons !== 1)
    conflict('The contract exceeds an available club-season budget.');
  return minimumRosterRepairOverrun(db, teamId, incomingPlayerId ?? '', salary);
}

export function minimumRosterRepairOverrun(
  db: DatabaseSync,
  teamId: string,
  _playerId: string,
  salary = policy.minimumSalary,
) {
  const ordinal = signingOrdinal(db, teamId);
  const before = committedSalary(db, teamId, ordinal);
  const budget = budgetForClubSeason(db, teamId, ordinal);
  return Math.max(0, before + salary - budget) - Math.max(0, before - budget);
}

function requiredContractOverrun(
  db: DatabaseSync,
  teamId: string,
  start: number,
  salary: number,
  seasons: number,
  incomingPlayerId?: string,
  projection?: readonly OfferBudgetProjection[],
) {
  return Math.max(
    0,
    ...contractBuckets(start, seasons, salary).map((bucket) => {
      const vacancyReserve = incomingPlayerId
        ? minimumVacancies(db, teamId, incomingPlayerId, bucket.clubSeasonOrdinal) *
          policy.minimumSalary
        : 0;
      return (
        committedSalary(db, teamId, bucket.clubSeasonOrdinal) +
        salary +
        vacancyReserve -
        budgetForClubSeason(db, teamId, bucket.clubSeasonOrdinal, projection)
      );
    }),
  );
}

export function affordableSalary(
  db: DatabaseSync,
  teamId: string,
  start: number,
  seasons: number,
  playerId: string,
) {
  const budget = db
    .prepare('SELECT annual_budget,closed_reason FROM club_budgets WHERE team_id=?')
    .get(teamId);
  if (!budget || budget.closed_reason) return 0;
  return Math.min(
    ...contractBuckets(start, seasons, policy.minimumSalary).map(
      (bucket) =>
        budgetForClubSeason(db, teamId, bucket.clubSeasonOrdinal) -
        committedSalary(db, teamId, bucket.clubSeasonOrdinal) -
        minimumVacancies(db, teamId, playerId, bucket.clubSeasonOrdinal) * policy.minimumSalary,
    ),
  );
}

export function expireContract(db: DatabaseSync, playerId: string, key: string, now: number) {
  const previous = activeContract(db, playerId);
  if (!previous) return false;
  const credits = Number(
    db
      .prepare('SELECT count(*) AS n FROM contract_season_credits WHERE contract_id=?')
      .get(previous.id)!.n,
  );
  if (credits < previous.seasons) conflict('The current guarantee has not completed.');
  db.prepare("UPDATE player_contracts SET status='expired',revision=revision+1 WHERE id=?").run(
    previous.id,
  );
  recordTransaction(db, previous, 'release', key, 'contract-expiry', now);
  db.prepare('UPDATE club_budgets SET revision=revision+1 WHERE team_id=?').run(previous.teamId);
  return true;
}

function recordTransaction(
  db: DatabaseSync,
  contract: Contract,
  kind: 'signing' | 'renewal' | 'release',
  key: string,
  source: string,
  now: number,
  visibilityOverride?: boolean,
) {
  const known = Boolean(
    db.prepare('SELECT public_known FROM players WHERE id=?').get(contract.playerId)?.public_known,
  );
  const publicVisible =
    visibilityOverride ?? (known || (kind === 'release' && source !== 'contract-expiry'));
  db.prepare(
    `INSERT INTO offseason_transactions(id,operation_key,league_id,player_id,team_id,contract_id,kind,source,occurred_at,public_visible)
    SELECT ?,?,d.league_id,?,?,?,?,?,?,? FROM teams t JOIN divisions d ON d.id=t.division_id WHERE t.id=?`,
  ).run(
    key,
    key,
    contract.playerId,
    contract.teamId,
    contract.id,
    kind,
    source,
    now,
    Number(publicVisible),
    contract.teamId,
  );
  recordClubMarketActivity(db, contract.teamId, key, kind);
  if (kind === 'signing' && publicVisible)
    signingHeadline(db, key, contract.teamId, contract.playerId, now);
}

export function releaseContract(
  db: DatabaseSync,
  playerId: string,
  key: string,
  now: number,
  source = 'commissioner',
  publicVisible?: boolean,
) {
  const contract = activeContract(db, playerId);
  if (!contract) return;
  for (const row of db
    .prepare(
      `SELECT o.season_id FROM club_season_ordinals o JOIN season_playoffs p ON p.season_id=o.season_id
    WHERE o.team_id=? AND p.champion_team_id IS NOT NULL`,
    )
    .all(contract.teamId))
    creditCompletedContracts(db, String(row.season_id));
  db.prepare(
    `INSERT INTO released_salary_obligations(contract_id,club_season_ordinal,salary)
    SELECT ?,value,? FROM json_each(?) WHERE NOT EXISTS(SELECT 1 FROM contract_season_credits
      WHERE contract_id=? AND club_season_ordinal=value)`,
  ).run(
    contract.id,
    contract.salary,
    JSON.stringify(
      contractBuckets(contract.startClubSeasonOrdinal, contract.seasons, contract.salary).map(
        (b) => b.clubSeasonOrdinal,
      ),
    ),
    contract.id,
  );
  db.prepare(
    `INSERT OR IGNORE INTO released_salary_obligations(contract_id,club_season_ordinal,salary)
    SELECT contract_id,club_season_ordinal,salary FROM contract_transfer_salary
    WHERE contract_id=? AND credited_season_id IS NULL`,
  ).run(contract.id);
  db.prepare(
    'DELETE FROM contract_transfer_salary WHERE contract_id=? AND credited_season_id IS NULL',
  ).run(contract.id);
  db.prepare("UPDATE player_contracts SET status='released',revision=revision+1 WHERE id=?").run(
    contract.id,
  );
  recordTransaction(db, contract, 'release', key, source, now, publicVisible);
  db.prepare('UPDATE club_budgets SET revision=revision+1 WHERE team_id=?').run(contract.teamId);
}

export function signContract(
  db: DatabaseSync,
  playerId: string,
  teamId: string,
  terms: ContractTerms,
  now: number,
  renewal = false,
) {
  const start = signingOrdinal(db, teamId);
  if (terms.offerId) {
    const offer = db
      .prepare(
        `SELECT 1 FROM offseason_offers WHERE id=? AND player_id=? AND team_id=?
      AND salary=? AND seasons=? AND start_club_season_ordinal=? AND status='live'`,
      )
      .get(terms.offerId, playerId, teamId, terms.salary, terms.seasons, start);
    if (!offer) conflict('The reserved offer is no longer available.');
    db.prepare("UPDATE offseason_offers SET status='accepted',revision=revision+1 WHERE id=?").run(
      terms.offerId,
    );
  }
  const projection = terms.offerId ? readOfferBudgetProjection(db, terms.offerId) : undefined;
  if (
    terms.minimumRosterRepair &&
    (terms.salary !== policy.minimumSalary ||
      terms.seasons !== 1 ||
      terms.source !== 'minimum-roster-repair' ||
      !terms.operationKey.startsWith('repair/') ||
      terms.offerId ||
      !hasRepairReceipt(db, terms.operationKey, playerId, teamId))
  )
    conflict('The minimum-roster repair exception is invalid.');
  if (activeContract(db, playerId)) conflict('This player already has an active contract.');
  assertAffordable(
    db,
    teamId,
    start,
    terms.salary,
    terms.seasons,
    playerId,
    projection,
    terms.minimumRosterRepair,
  );
  db.prepare(
    `INSERT INTO player_contracts(id,player_id,team_id,salary,seasons,start_club_season_ordinal,status,policy_version,provenance)
    VALUES(?,?,?,?,?,?,'active',?,?)`,
  ).run(
    terms.operationKey,
    playerId,
    teamId,
    terms.salary,
    terms.seasons,
    start,
    policy.version,
    terms.source ?? 'commissioner',
  );
  db.prepare('DELETE FROM player_unsigned_streaks WHERE player_id=?').run(playerId);
  recordTransaction(
    db,
    activeContract(db, playerId)!,
    renewal ? 'renewal' : 'signing',
    terms.operationKey,
    terms.source ?? 'commissioner',
    now,
    terms.publicVisible,
  );
  db.prepare('UPDATE club_budgets SET revision=revision+1 WHERE team_id=?').run(teamId);
}

function hasRepairReceipt(
  db: DatabaseSync,
  operationKey: string,
  playerId: string,
  teamId: string,
) {
  const receipt = db
    .prepare(
      `SELECT r.employer_team_id AS teamId,r.player_id AS playerId,r.role,r.outcome,r.payload,r.salary,r.budget_overrun AS overrun
       FROM offseason_repair_receipts r JOIN offseason_windows w ON w.season_id=r.season_id
       WHERE r.operation_key=? AND w.phase='repair'`,
    )
    .get(operationKey);
  if (
    !receipt ||
    receipt.teamId !== teamId ||
    receipt.playerId !== playerId ||
    !['generated', 'signed'].includes(String(receipt.outcome)) ||
    receipt.salary !== policy.minimumSalary ||
    receipt.overrun !== minimumRosterRepairOverrun(db, teamId, playerId)
  )
    return false;
  const {
    injuredPlayerId,
    assignedClub,
    obligationSeasons,
    emergencyMinimumRepair,
    policyExceptions,
  } = JSON.parse(String(receipt.payload)) as {
    injuredPlayerId?: unknown;
    assignedClub?: unknown;
    obligationSeasons?: unknown;
    emergencyMinimumRepair?: unknown;
    policyExceptions?: unknown;
  };
  if (obligationSeasons !== 1) return false;
  if (emergencyMinimumRepair !== undefined || policyExceptions !== undefined) {
    if (
      emergencyMinimumRepair !== true ||
      !Array.isArray(policyExceptions) ||
      !policyExceptions.length ||
      new Set(policyExceptions).size !== policyExceptions.length ||
      policyExceptions.some(
        (exception) => exception !== 'annual-salary-cap' && exception !== 'second-chances',
      )
    )
      return false;
  }
  if (typeof assignedClub !== 'string') return false;
  if (typeof injuredPlayerId !== 'string') {
    const count = Number(
      db
        .prepare(
          `SELECT count(*) AS n FROM player_memberships m JOIN players p ON p.id=m.player_id
      WHERE m.team_id=? AND m.role=? AND m.ended_at IS NULL AND p.retired=0`,
        )
        .get(assignedClub, receipt.role)?.n,
    );
    return count < policy.rosterTargets[receipt.role as 'batter' | 'pitcher'];
  }
  const injured = db
    .prepare(
      `SELECT p.role FROM players p JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
       WHERE p.id=? AND m.team_id=? AND p.retired=0`,
    )
    .get(injuredPlayerId, assignedClub);
  return (
    injured?.role === receipt.role &&
    unavailableClubPlayers(db, assignedClub).some(({ id }) => id === injuredPlayerId)
  );
}

function minimumVacancies(db: DatabaseSync, teamId: string, playerId: string, ordinal: number) {
  const rows = db
    .prepare(
      `SELECT p.role,count(*) AS count FROM (
      SELECT c.player_id FROM player_contracts c WHERE c.team_id=$team AND c.status='active'
        AND $ordinal BETWEEN c.start_club_season_ordinal AND c.start_club_season_ordinal+c.seasons-1
      UNION SELECT o.player_id FROM offseason_offers o WHERE o.team_id=$team AND o.status='live'
        AND $ordinal BETWEEN o.start_club_season_ordinal AND o.start_club_season_ordinal+o.seasons-1
    ) covered JOIN players p ON p.id=covered.player_id WHERE p.retired=0 AND p.id<>$person
    GROUP BY p.role`,
    )
    .all({ $team: teamId, $ordinal: ordinal, $person: playerId });
  const incoming = db.prepare('SELECT role FROM players WHERE id=?').get(playerId)?.role;
  return (['batter', 'pitcher'] as const).reduce(
    (sum, role) =>
      sum +
      Math.max(
        0,
        policy.rosterTargets[role] -
          Number(rows.find((r) => r.role === role)?.count ?? 0) -
          Number(incoming === role),
      ),
    0,
  );
}

/** Called within the membership transaction, after live-game and identity guards. */
export function changeMembershipContract(
  db: DatabaseSync,
  playerId: string,
  nextTeam: string | null,
  now: number,
  terms?: ContractTerms,
) {
  if (
    nextTeam &&
    db
      .prepare(
        `SELECT l.archived FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
      )
      .get(nextTeam)?.archived
  )
    conflict('An archived league cannot accept players.');
  const revision = db.prepare('SELECT revision FROM players WHERE id=?').get(playerId)!.revision;
  const existing = activeContract(db, playerId);
  if (existing && existing.teamId === nextTeam) return;
  if (existing && (terms?.source === 'roster-repair' || terms?.source === 'minimum-roster-repair'))
    conflict('Roster repair cannot replace an existing contract.');
  const key = terms?.operationKey ?? `membership/${playerId}/${revision}`;
  releaseContract(db, playerId, `${key}/release`, now, terms?.source);
  if (nextTeam && db.prepare('SELECT 1 FROM club_budgets WHERE team_id=?').get(nextTeam))
    signContract(
      db,
      playerId,
      nextTeam,
      terms ?? { salary: policy.minimumSalary, seasons: 1, operationKey: key },
      now,
    );
}
