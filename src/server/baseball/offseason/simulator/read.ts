import type { DatabaseSync } from 'node:sqlite';
import type {
  OffseasonSimulatorClub,
  OffseasonSimulatorDecision,
  OffseasonSimulatorRun,
  OffseasonSimulatorTimelineEvent,
} from '#models/offseason-simulator';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { readPublicOffseasonProgress, readPublicTransactions } from '#server/baseball/offseason/public-read';
import { readFrontOfficePolicy } from '#server/baseball/offseason/windows/repository';
import { committedSalaryBreakdown } from '#server/baseball/offseason/finance/ledger';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { marketPolicy } from '#data/offseason/market-policy';
import { frontOfficePolicy } from '#data/offseason/front-office-policy';
import type { OffseasonSimulatorConfig } from '#models/offseason-simulator';
import { defaultFixedRosterPercentage } from '#models/offseason-simulator';
import { displayPlayerName } from '#server/baseball/players/display-name';
import type { LeagueClass } from '#models/league/classification';

export interface SimulatorRunMetadata {
  readonly id: string;
  readonly seed: number;
  readonly poolSize: number;
  readonly scenario: OffseasonSimulatorRun['scenario'];
  readonly mode: OffseasonSimulatorRun['mode'];
  readonly traceEnabled: boolean;
  readonly config: OffseasonSimulatorConfig;
  readonly sourceSeasonIds: readonly string[];
  readonly requestedStatus: OffseasonSimulatorRun['status'];
  readonly transientBlockedReason: string | null;
}

export function readSimulatorRun(db: DatabaseSync, metadata: SimulatorRunMetadata) {
  const seasons = runSeasons(db, metadata.sourceSeasonIds);
  const windows = readWindows(db, metadata.sourceSeasonIds);
  const trace = db
    .prepare('SELECT row_count AS rows,truncated FROM simulator_trace_meta WHERE run_id=?')
    .get(metadata.id);
  const publications = readPublications(db, metadata.seed, seasons);
  const phase = runPhase(windows);
  const blockedReason =
    windows.find(({ blockedReason }) => blockedReason)?.blockedReason ||
    publications.find(({ state }) => state === 'failed')?.error ||
    metadata.transientBlockedReason;
  const status = runStatus(metadata.requestedStatus, blockedReason, publications, phase);
  const clubs = retainInitialRosterCounts(db, readSimulatorClubs(db, metadata.sourceSeasonIds));
  const decisions = metadata.traceEnabled
    ? readSimulatorDecisions(db, metadata.id, metadata.sourceSeasonIds, Boolean(trace?.truncated))
    : [];
  const publicTransactions = seasons.flatMap(
    ({ leagueId }) => readPublicTransactions(db, { leagueId, limit: 100 }).entries,
  );
  const timeline = readSimulatorTimeline(db, metadata.sourceSeasonIds, seasons);
  return {
    id: metadata.id,
    seed: metadata.seed,
    poolSize: metadata.poolSize,
    fixedRosterPercentage: metadata.config.fixedRosterPercentage ?? defaultFixedRosterPercentage,
    scenario: metadata.scenario,
    mode: metadata.mode,
    status,
    phase,
    round: Number(windows[0]?.round ?? 0),
    blockedReason,
    traceEnabled: metadata.traceEnabled,
    traceRows: Number(trace?.rows ?? 0),
    traceTruncated: Boolean(trace?.truncated),
    unsignedPool: Number(
      db
        .prepare(
          `SELECT count(*) AS total FROM players p WHERE p.retired=0
           AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=p.id AND m.ended_at IS NULL)
           AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=p.id AND c.status='active')`,
        )
        .get()?.total ?? 0,
    ),
    clubs,
    decisions,
    timeline,
    spectatorPreview: {
      progress: readPublicOffseasonProgress(db, metadata.sourceSeasonIds[0]!),
      transactions: publicTransactions,
    },
  } satisfies OffseasonSimulatorRun;
}

function retainInitialRosterCounts(db: DatabaseSync, clubs: readonly OffseasonSimulatorClub[]) {
  const exists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='simulator_report_state'")
    .get();
  if (!exists) return clubs;
  const saved = db.prepare('SELECT value FROM simulator_report_state WHERE key=?').get('before');
  if (typeof saved?.value !== 'string') return clubs;
  const before = JSON.parse(String(saved.value)) as { clubs?: readonly OffseasonSimulatorClub[] };
  const initialByTeam = new Map((before.clubs ?? []).map((club) => [club.id, club]));
  return clubs.map((club) => {
    const initial = initialByTeam.get(club.id);
    return initial
      ? {
          ...club,
          initialRosterSize: initial.initialRosterSize,
          fixedRosterCount: initial.fixedRosterCount,
        }
      : club;
  });
}

function runStatus(
  requested: OffseasonSimulatorRun['status'],
  blockedReason: string | null | undefined,
  publications: readonly { state: string | null }[],
  phase: string,
): OffseasonSimulatorRun['status'] {
  if (requested === 'running' || requested === 'paused') return requested;
  if (blockedReason) return 'blocked';
  if (
    phase === 'published' ||
    (publications.length > 0 && publications.every(({ state }) => state === 'published'))
  )
    return 'complete';
  return requested;
}

function runSeasons(db: DatabaseSync, seasonIds: readonly string[]) {
  return db
    .prepare(
      `SELECT s.id AS seasonId,s.league_id AS leagueId FROM seasons s
       WHERE s.id IN (${seasonIds.map(() => '?').join(',')}) ORDER BY s.league_id`,
    )
    .all(...seasonIds)
    .map(({ seasonId, leagueId }) => ({ seasonId: String(seasonId), leagueId: String(leagueId) }));
}

function readWindows(db: DatabaseSync, seasonIds: readonly string[]) {
  return db
    .prepare(
      `SELECT season_id AS seasonId,phase,round,blocked_reason AS blockedReason
       FROM offseason_windows WHERE season_id IN (${seasonIds.map(() => '?').join(',')}) ORDER BY season_id`,
    )
    .all(...seasonIds)
    .map((row) => ({
      seasonId: String(row.seasonId),
      phase: String(row.phase),
      round: Number(row.round),
      blockedReason: typeof row.blockedReason === 'string' ? row.blockedReason : null,
    }));
}

function readPublications(
  db: DatabaseSync,
  seed: number,
  seasons: readonly { leagueId: string }[],
) {
  return seasons.map(({ leagueId }) => {
    const row = db
      .prepare('SELECT state,error FROM season_publication_requests WHERE id=?')
      .get(publicationRequestId(seed, leagueId));
    return {
      leagueId,
      state: typeof row?.state === 'string' ? row.state : null,
      error: typeof row?.error === 'string' ? row.error : null,
    };
  });
}

function publicationRequestId(seed: number, leagueId: string) {
  return `sim-${seed}-${leagueId}-publication`;
}

function runPhase(windows: ReturnType<typeof readWindows>) {
  if (!windows.length) return 'preparing';
  if (windows.every(({ phase }) => phase === 'published')) return 'published';
  return windows.find(({ phase }) => phase !== 'ready' && phase !== 'published')?.phase ?? 'ready';
}

function readSimulatorClubs(
  db: DatabaseSync,
  seasonIds: readonly string[],
): OffseasonSimulatorClub[] {
  const clubs = db
    .prepare(
      `SELECT DISTINCT sc.team_id AS id,t.name,s.classification FROM season_clubs sc
       JOIN teams t ON t.id=sc.team_id JOIN seasons s ON s.id=sc.season_id
       WHERE sc.season_id IN (${seasonIds.map(() => '?').join(',')}) ORDER BY sc.team_id`,
    )
    .all(...seasonIds);
  return clubs.map((row) => {
    const { id, name } = row;
    const teamId = String(id);
    const counts = db
      .prepare(
        `SELECT p.role,count(*) AS count FROM player_memberships m JOIN players p ON p.id=m.player_id
         WHERE m.team_id=? AND m.ended_at IS NULL AND p.retired=0 GROUP BY p.role`,
      )
      .all(teamId);
    const count = new Map(counts.map(({ role, count }) => [String(role), Number(count)]));
    const budget = db.prepare('SELECT annual_budget FROM club_budgets WHERE team_id=?').get(teamId);
    const initialRoster = db
      .prepare(
        `SELECT count(*) AS size,sum(CASE WHEN c.seasons=? THEN 1 ELSE 0 END) AS fixed
         FROM player_contracts c JOIN player_memberships m
           ON m.player_id=c.player_id AND m.team_id=c.team_id AND m.ended_at IS NULL
         WHERE c.team_id=? AND c.provenance='initial-roster' AND c.status='active'`,
      )
      .get(initialFinancialPolicy.maximumTerm, teamId);
    const finance = committedSalaryBreakdown(db, teamId, signingOrdinal(db, teamId));
    const policy = readFrontOfficePolicy(db, teamId);
    const batters = count.get('batter') ?? 0;
    const pitchers = count.get('pitcher') ?? 0;
    return {
      id: teamId,
      name: String(name),
      classification: String(row.classification ?? 'sun') as LeagueClass,
      initialRosterSize: Number(initialRoster?.size ?? 0),
      fixedRosterCount: Number(initialRoster?.fixed ?? 0),
      batters,
      pitchers,
      batterNeed: Math.max(0, initialFinancialPolicy.rosterTargets.batter - batters),
      pitcherNeed: Math.max(0, initialFinancialPolicy.rosterTargets.pitcher - pitchers),
      annualBudget: Number(budget?.annual_budget ?? 0),
      commitments: finance.total,
      quirks: policy.quirks.filter(({ strength }) => strength > 0).map(({ key }) => key),
    };
  });
}

function readSimulatorDecisions(
  db: DatabaseSync,
  runId: string,
  seasonIds: readonly string[],
  traceTruncated: boolean,
): OffseasonSimulatorDecision[] {
  const decisions: OffseasonSimulatorDecision[] = db
    .prepare(
      `SELECT d.id,d.tick_id AS tickId,d.team_id AS teamId,d.player_id AS playerId,p.player,
       tw.phase,tw.round,d.stage,d.outcome,d.reason,d.details FROM simulator_trace d
       JOIN players p ON p.id=d.player_id
       LEFT JOIN offseason_tick_clubs c ON c.tick_id=d.tick_id AND c.team_id=d.team_id
       LEFT JOIN offseason_tick_windows tw ON tw.tick_id=c.tick_id AND tw.season_id=c.season_id
       WHERE d.run_id=? ORDER BY d.id DESC LIMIT 1200`,
    )
    .all(runId)
    .map((row) => {
      const profile = JSON.parse(String(row.player)) as { name?: string };
      return {
        id: Number(row.id),
        tickId: Number(row.tickId),
        teamId: String(row.teamId),
        playerId: String(row.playerId),
        playerName: profile.name ?? String(row.playerId),
        phase: String(row.phase ?? 'unknown'),
        round: Number(row.round ?? 0),
        stage: String(row.stage),
        outcome: String(row.outcome),
        ...(typeof row.reason === 'string' && { reason: row.reason }),
        details: JSON.parse(String(row.details)) as unknown,
      };
    });
  const evaluated = new Set(
    decisions
      .filter(({ stage }) => stage === 'evaluation')
      .map(({ tickId, teamId, playerId }) => `${tickId}/${teamId}/${playerId}`),
  );
  const clubs = db
    .prepare(
      `SELECT c.tick_id AS tickId,c.team_id AS teamId,c.candidates,c.cursor,tw.phase,tw.round
       FROM offseason_tick_clubs c JOIN offseason_tick_windows tw
         ON tw.tick_id=c.tick_id AND tw.season_id=c.season_id
       WHERE c.season_id IN (${seasonIds.map(() => '?').join(',')}) ORDER BY c.tick_id,c.team_id`,
    )
    .all(...seasonIds);
  let id = -1;
  for (const club of clubs) {
    const tickId = Number(club.tickId);
    const teamId = String(club.teamId);
    const candidates = JSON.parse(String(club.candidates)) as string[];
    candidates.forEach((playerId, index) => {
      if (evaluated.has(`${tickId}/${teamId}/${playerId}`)) return;
      const inspected = index < Number(club.cursor);
      decisions.push({
        id: id--,
        tickId,
        teamId,
        playerId,
        playerName: playerDisplayName(db, playerId),
        phase: String(club.phase),
        round: Number(club.round),
        stage: 'evaluation',
        outcome: inspected ? 'not-recorded' : 'not-evaluated',
        reason: inspected
          ? traceTruncated
            ? 'trace-limit'
            : 'evaluation-not-recorded'
          : 'collector-cursor',
        details: { collectorInspected: inspected, traceTruncated },
      });
    });
  }
  return decisions.slice(0, 1500);
}

function playerDisplayName(db: DatabaseSync, playerId: string) {
  const row = db.prepare('SELECT player FROM players WHERE id=?').get(playerId);
  if (!row) return playerId;
  return displayPlayerName(
    JSON.parse(String(row.player)) as Parameters<typeof displayPlayerName>[0],
  ).name;
}

function readSimulatorTimeline(
  db: DatabaseSync,
  sourceSeasonIds: readonly string[],
  seasons: readonly { leagueId: string }[],
): OffseasonSimulatorTimelineEvent[] {
  const leagueIds = [...new Set(seasons.map(({ leagueId }) => leagueId))];
  return [
    ...transactionEvents(db, leagueIds),
    ...bidEvents(db, sourceSeasonIds),
    ...refusalEvents(db, sourceSeasonIds),
    ...callupEvents(db),
    ...repairEvents(db, sourceSeasonIds),
  ].sort((a, b) => b.occurredAt - a.occurredAt || b.id.localeCompare(a.id));
}

function bidEvents(db: DatabaseSync, seasonIds: readonly string[]) {
  const bids = db
    .prepare(
      `SELECT p.id,p.phase,p.status,p.team_id AS teamId,p.player_id AS playerId,
       t.started_at AS occurredAt,pl.player,tm.name AS teamName
       FROM offseason_proposals p JOIN offseason_ticks t ON t.id=p.tick_id
       JOIN players pl ON pl.id=p.player_id JOIN teams tm ON tm.id=p.team_id
       WHERE p.season_id IN (${seasonIds.map(() => '?').join(',')}) ORDER BY t.started_at,p.id`,
    )
    .all(...seasonIds);
  return bids.map((row) => ({
    id: `bid:${String(row.id)}`,
    occurredAt: Number(row.occurredAt),
    kind: row.phase === 'renewing' ? 'renewal-bid' : 'bid',
    player: { id: String(row.playerId), name: playerName(row.player) },
    team: { id: String(row.teamId), name: String(row.teamName) },
    detail: `Offer ${String(row.status)}`,
  }));
}

function transactionEvents(db: DatabaseSync, leagueIds: readonly string[]) {
  const transactions = db
    .prepare(
      `SELECT tx.id,tx.kind,tx.source,tx.occurred_at AS occurredAt,tx.player_id AS playerId,p.player,
       tx.team_id AS teamId,t.name AS teamName FROM offseason_transactions tx
       JOIN players p ON p.id=tx.player_id JOIN teams t ON t.id=tx.team_id
       WHERE tx.league_id IN (${leagueIds.map(() => '?').join(',')})
         AND tx.source!='initial-roster' ORDER BY tx.occurred_at,tx.id`,
    )
    .all(...leagueIds);
  return transactions.map((row) => ({
    id: `transaction:${String(row.id)}`,
    occurredAt: Number(row.occurredAt),
    kind: row.kind === 'release' && row.source === 'contract-expiry' ? 'expiry' : String(row.kind),
    player: { id: String(row.playerId), name: playerName(row.player) },
    team: { id: String(row.teamId), name: String(row.teamName) },
  }));
}

function refusalEvents(db: DatabaseSync, seasonIds: readonly string[]) {
  const refusals = db
    .prepare(
      `SELECT p.id,p.tick_id AS tickId,p.team_id AS teamId,p.player_id AS playerId,
       t.started_at AS occurredAt,pl.player,tm.name AS teamName
       FROM offseason_proposals p JOIN offseason_ticks t ON t.id=p.tick_id
       JOIN players pl ON pl.id=p.player_id JOIN teams tm ON tm.id=p.team_id
       WHERE p.season_id IN (${seasonIds.map(() => '?').join(',')}) AND p.phase='market' AND p.status='rejected'
       ORDER BY t.started_at,p.id`,
    )
    .all(...seasonIds);
  return refusals.map((row) => ({
    id: `refusal:${String(row.id)}`,
    occurredAt: Number(row.occurredAt),
    kind: 'refusal',
    player: { id: String(row.playerId), name: playerName(row.player) },
    team: { id: String(row.teamId), name: String(row.teamName) },
  }));
}

function callupEvents(db: DatabaseSync) {
  const callups = db
    .prepare(
      `SELECT r.operation_key AS id,r.player_id AS playerId,r.completed_at AS occurredAt,
       p.player,t.id AS teamId,t.name AS teamName FROM farm_move_receipts r
       JOIN players p ON p.id=r.player_id JOIN teams t ON t.id=r.to_team_id
       WHERE r.operation_key LIKE 'market-depth/%' ORDER BY r.completed_at,r.operation_key`,
    )
    .all();
  return callups.map((row) => ({
    id: `callup:${String(row.id)}:${String(row.playerId)}`,
    occurredAt: Number(row.occurredAt),
    kind: 'callup',
    player: { id: String(row.playerId), name: playerName(row.player) },
    team: { id: String(row.teamId), name: String(row.teamName) },
  }));
}

function repairEvents(db: DatabaseSync, seasonIds: readonly string[]) {
  const repairs = db
    .prepare(
      `SELECT r.operation_key AS id,r.outcome,r.reason,r.player_id AS playerId,
       r.completed_at AS occurredAt,p.player,coalesce(r.employer_team_id,r.team_id) AS teamId,t.name AS teamName
       FROM offseason_repair_receipts r LEFT JOIN players p ON p.id=r.player_id
       JOIN teams t ON t.id=coalesce(r.employer_team_id,r.team_id)
       WHERE r.season_id IN (${seasonIds.map(() => '?').join(',')}) ORDER BY r.completed_at,r.operation_key`,
    )
    .all(...seasonIds);
  return repairs.map((row) => ({
    id: `repair:${String(row.id)}`,
    occurredAt: Number(row.occurredAt),
    kind: `repair-${String(row.outcome)}`,
    ...(row.player && { player: { id: String(row.playerId), name: playerName(row.player) } }),
    team: { id: String(row.teamId), name: String(row.teamName) },
    detail: String(row.reason),
  }));
}

function playerName(profile: unknown) {
  return displayPlayerName(JSON.parse(String(profile)) as Parameters<typeof displayPlayerName>[0])
    .name;
}

export function simulatorReport(db: DatabaseSync, metadata: SimulatorRunMetadata) {
  const view = readSimulatorRun(db, metadata);
  const publications = readPublications(
    db,
    metadata.seed,
    runSeasons(db, metadata.sourceSeasonIds),
  );
  const traces = db
    .prepare(
      `SELECT tick_id AS tickId,team_id AS teamId,player_id AS playerId,stage,outcome,reason,details
       FROM simulator_trace WHERE run_id=? ORDER BY id`,
    )
    .all(metadata.id)
    .map((row) => ({ ...row, details: JSON.parse(String(row.details)) as unknown }));
  const before = JSON.parse(
    String(
      db.prepare('SELECT value FROM simulator_report_state WHERE key=?').get('before')?.value ??
        '{}',
    ),
  ) as unknown;
  return {
    runId: metadata.id,
    mode: metadata.mode,
    seed: metadata.seed,
    fixture: {
      preset: 'short',
      poolSize: metadata.poolSize,
      scenario: metadata.scenario,
      options: metadata.config,
      historicalEvidence: 'No historical evidence was authored for this fixture.',
    },
    policyVersions: {
      market: marketPolicy.version,
      frontOffice: frontOfficePolicy.version,
      funding: initialFinancialPolicy.fundingVersion,
    },
    before,
    after: {
      clubs: view.clubs,
      transactions: view.timeline,
      phase: view.phase,
      status: view.status,
    },
    publication: publications[0] ?? { state: null, error: null },
    publications,
    decisions: traces,
    trace: { enabled: metadata.traceEnabled, rows: traces.length, truncated: view.traceTruncated },
    publicPreview: view.spectatorPreview,
  };
}

export function saveSimulatorBefore(db: DatabaseSync, clubs: readonly OffseasonSimulatorClub[]) {
  db.exec(`CREATE TABLE simulator_report_state (key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT`);
  db.prepare('INSERT INTO simulator_report_state(key,value) VALUES(?,?)').run(
    'before',
    JSON.stringify({ clubs }),
  );
}
