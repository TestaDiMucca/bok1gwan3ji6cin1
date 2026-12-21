import type { DatabaseSync } from 'node:sqlite';
import type {
  PublicContractTerms,
  PublicOffseasonProgress,
  PublicOffseasonTransaction,
  PublicPlayerContracts,
  PublicTransactionPage,
} from '#models/offseason';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { readOffseason } from '#server/baseball/offseason/windows/repository';
import { tradeActivity } from '#server/baseball/offseason/trades/public-activity';

type Cursor = { occurredAt: number; id: string };
type TransactionRow = Record<string, unknown>;

export function parseTransactionCursor(value: string | undefined): Cursor | undefined {
  if (!value) return undefined;
  const split = value.indexOf('~');
  if (split < 1 || split === value.length - 1) return undefined;
  const occurredAt = Number(value.slice(0, split));
  let id: string;
  try {
    id = decodeURIComponent(value.slice(split + 1));
  } catch {
    return undefined;
  }
  return Number.isSafeInteger(occurredAt) && id.length <= 200 ? { occurredAt, id } : undefined;
}

export function readPublicOffseasonProgress(
  db: DatabaseSync,
  seasonId: string,
): PublicOffseasonProgress | null {
  const value = readOffseason(db, seasonId);
  if (!value) return null;
  return {
    blocked: Boolean(value.blockedReason),
    advancing:
      !value.paused &&
      !value.worldPaused &&
      (value.advancing || (value.phase === 'renewing' && value.round === value.rounds)),
    nextDue: value.blockedReason || value.paused || value.worldPaused ? null : value.nextDue,
    phase: value.phase,
    round: value.round,
    rounds: value.rounds,
    paused: value.paused || value.worldPaused,
  };
}

export function readPublicTransactions(
  db: DatabaseSync,
  options: {
    leagueId?: string;
    teamId?: string;
    playerId?: string;
    cursor?: Cursor;
    limit?: number;
  } = {},
): PublicTransactionPage {
  const limit = Math.min(100, Math.max(1, options.limit ?? 25));
  const conditions = ['p.public_known=1', 'tx.public_visible=1'];
  if (!options.playerId) conditions.push("tx.source<>'initial-roster'");
  const values: (string | number)[] = [];
  if (options.leagueId) {
    conditions.push('tx.league_id=?');
    values.push(options.leagueId);
  }
  if (options.teamId) {
    conditions.push('tx.team_id=?');
    values.push(options.teamId);
  }
  if (options.playerId) {
    conditions.push('tx.player_id=?');
    values.push(options.playerId);
  }
  if (options.cursor) {
    conditions.push('(tx.occurred_at<? OR (tx.occurred_at=? AND tx.id<?))');
    values.push(options.cursor.occurredAt, options.cursor.occurredAt, options.cursor.id);
  }
  const rows = db
    .prepare(
      `SELECT tx.id,tx.player_id AS playerId,p.player,tx.team_id AS teamId,t.name AS teamName,
        tx.kind,tx.source,tx.occurred_at AS occurredAt,c.id AS contractId,c.salary,c.seasons,c.status AS contractStatus,
        employer.name AS employerName
       FROM offseason_transactions tx JOIN players p ON p.id=tx.player_id
       JOIN teams t ON t.id=tx.team_id
       LEFT JOIN player_contracts c ON c.id=tx.contract_id
       LEFT JOIN teams employer ON employer.id=c.team_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY tx.occurred_at DESC,tx.id DESC LIMIT ?`,
    )
    .all(...values, limit + 1) as TransactionRow[];
  const combined = [...rows.map(mapTransaction), ...tradeActivity(db, options, limit + 1)].sort(
    (a, b) => b.occurredAt - a.occurredAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
  const hasMore = combined.length > limit;
  const entries = combined.slice(0, limit);
  const last = entries.at(-1);
  return {
    entries,
    nextCursor: hasMore && last ? `${last.occurredAt}~${encodeURIComponent(last.id)}` : null,
  };
}

export function readPublicPlayerContracts(
  db: DatabaseSync,
  playerId: string,
): PublicPlayerContracts | undefined {
  const known = db.prepare('SELECT 1 FROM players WHERE id=? AND public_known=1').get(playerId);
  if (!known) return undefined;
  const current = db
    .prepare(
      `SELECT c.id,c.salary,c.seasons,c.status AS contractStatus,t.id AS employerId,t.name AS employerName,
        CASE WHEN l.competition_kind='farm' THEN parent.id ELSE a.id END AS assignmentId,
        CASE WHEN l.competition_kind='farm' THEN parent.name ELSE a.name END AS assignmentName,
        CASE WHEN l.competition_kind='farm' THEN CASE WHEN f.active=1 THEN 'farm' ELSE 'reserve' END END AS assignmentStatus
       FROM player_contracts c JOIN teams t ON t.id=c.team_id
       LEFT JOIN player_memberships m ON m.player_id=c.player_id AND m.ended_at IS NULL
       LEFT JOIN teams a ON a.id=m.team_id
       LEFT JOIN divisions d ON d.id=a.division_id LEFT JOIN leagues l ON l.id=d.league_id
       LEFT JOIN club_farm_links f ON f.farm_team_id=a.id
       LEFT JOIN teams parent ON parent.id=f.parent_team_id
       WHERE c.player_id=? AND c.status='active'`,
    )
    .get(playerId) as TransactionRow | undefined;
  const history = readPublicTransactions(db, { playerId, limit: 100 }).entries;
  return {
    ...(current && { current: mapContract(current) }),
    history,
  };
}

function mapTransaction(row: TransactionRow): PublicOffseasonTransaction {
  const player = displayPlayerName(
    JSON.parse(String(row.player)) as Parameters<typeof displayPlayerName>[0],
  ).name;
  const contract = row.contractId ? mapContract(row) : undefined;
  return {
    id: String(row.id),
    player: { id: String(row.playerId), name: player },
    team: { id: String(row.teamId), name: String(row.teamName) },
    kind:
      row.source === 'initial-roster'
        ? 'initial'
        : (row.kind as PublicOffseasonTransaction['kind']),
    occurredAt: Number(row.occurredAt),
    ...(contract && { contract }),
  };
}

function mapContract(row: TransactionRow): PublicContractTerms {
  const salary = Number(row.salary);
  const seasons = Number(row.seasons);
  return {
    salary,
    seasons,
    totalGuarantee: salary * seasons,
    status: row.contractStatus as PublicContractTerms['status'],
    employer: {
      id: String(row.employerId ?? row.teamId),
      name: String(row.employerName ?? row.teamName),
    },
    ...(typeof row.assignmentId === 'string' && {
      assignment: {
        id: String(row.assignmentId),
        name: String(row.assignmentName),
        ...(row.assignmentStatus === 'farm' || row.assignmentStatus === 'reserve'
          ? { status: row.assignmentStatus }
          : {}),
      },
    }),
  };
}
