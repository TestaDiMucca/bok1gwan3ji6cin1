import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import type { ClubStyle, LeagueBatter, LeaguePitcher } from '#models/league/league';
import { tradePolicy as policy } from '#data/offseason/trade-policy';
import { randomFor } from '#helpers/generation/selection';
import {
  capturePlayerSnapshot,
  freezePlayerSnapshot,
  type PlayerSnapshot,
} from '#server/baseball/offseason/snapshots/player';
import { evaluatePlayer } from '#server/baseball/offseason/evaluation/valuation';
import { readFrontOfficePolicy } from '#server/baseball/offseason/windows/repository';
import { readTeamRoster } from '#server/baseball/league/repository';
import { roleCoverage } from './roster-pressure.ts';
import { tradeClub, type TradeClub, type TradeProposal } from './settlement.ts';

interface Candidate {
  id: string;
  revision: number;
  role: 'batter' | 'pitcher';
  slot: number;
  salary: number;
  seasons: number;
  snapshot: PlayerSnapshot;
}
interface Club {
  guard: TradeClub;
  classification: 'sun' | 'earth' | 'moon';
  style: ClubStyle;
  policy: ReturnType<typeof readFrontOfficePolicy>['effective']['market'];
  candidates: Candidate[];
  roster: {
    id: string;
    role: 'batter' | 'pitcher';
    profile: LeagueBatter | LeaguePitcher;
    slot: number;
  }[];
}

export function captureTradeClub(
  db: DatabaseSync,
  teamId: string,
  seasonId: string,
  kind?: 'midseason',
): Club | undefined {
  const guard = tradeClub(db, teamId, seasonId, kind);
  if (!guard) return undefined;
  const classification = db.prepare('SELECT classification FROM seasons WHERE id=?').get(seasonId)!
    .classification as Club['classification'];
  const style = readTeamRoster(db, teamId)?.style;
  if (!style) return undefined;
  const rows = db
    .prepare(
      `SELECT p.id,p.role,p.player,p.revision,m.slot,c.salary,
    c.seasons-(SELECT count(*) FROM contract_season_credits x WHERE x.contract_id=c.id) AS seasons,m.team_id
    FROM player_contracts c JOIN players p ON p.id=c.player_id
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE c.team_id=? AND c.status='active' AND p.retired=0
    AND c.seasons>(SELECT count(*) FROM contract_season_credits x WHERE x.contract_id=c.id) AND NOT EXISTS(
      SELECT 1 FROM player_designations d WHERE d.player_id=p.id AND d.resolved_at IS NULL)
    ORDER BY m.slot DESC,p.id`,
    )
    .all(teamId);
  const roster = rows
    .filter((r) => r.team_id === teamId)
    .map((r) => ({
      id: String(r.id),
      role: r.role as 'batter' | 'pitcher',
      profile: JSON.parse(String(r.player)) as LeagueBatter | LeaguePitcher,
      slot: Number(r.slot),
    }));
  // Spread the shortlist across roles and positions. Prefer depth players within each group.
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const profile = JSON.parse(String(row.player)) as LeagueBatter;
    const key =
      row.role === 'pitcher'
        ? `pitcher/${Number(row.slot) <= 5 ? 'rotation' : 'bullpen'}`
        : `batter/${profile.position}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  const selected = [...groups]
    .sort(
      ([a], [b]) =>
        randomFor(68441, `${seasonId}/${teamId}/${a}`)() -
        randomFor(68441, `${seasonId}/${teamId}/${b}`)(),
    )
    .flatMap(([, group]) => group.slice(0, 1))
    .slice(0, policy.shortlist);
  const candidates = selected.map((r) => ({
    id: String(r.id),
    revision: Number(r.revision),
    role: r.role as Candidate['role'],
    slot: Number(r.slot),
    salary: Number(r.salary),
    seasons: Number(r.seasons),
    snapshot: kind
      ? capturePlayerSnapshot(
          db,
          `trade/${seasonId}/${teamId}/${guard.windowRevision}/${guard.organizationRevision}`,
          String(r.id),
          teamId,
        )
      : freezePlayerSnapshot(db, `trade/${seasonId}/${teamId}`, String(r.id), teamId),
  }));
  return {
    guard,
    roster,
    candidates,
    classification,
    style,
    policy: readFrontOfficePolicy(db, teamId).effective.market,
  };
}

function valueFor(player: Candidate, club: Club, removed: readonly string[]) {
  const roster = club.roster.filter(({ id }) => !removed.includes(id));
  const { classification, style, policy: policyForClub } = club;
  const role = player.role === 'pitcher' ? (player.slot <= 5 ? 'rotation' : 'bullpen') : 'bench';
  const position =
    player.role === 'batter' ? (player.snapshot.projected as LeagueBatter).position : undefined;
  const valuation = evaluatePlayer(player.snapshot, {
    role,
    position,
    classification,
    clubPolicy: policyForClub,
    style,
  });
  const coverage = roleCoverage(
    roster,
    player.role,
    position,
    player.role === 'pitcher' ? player.slot <= 5 : undefined,
  );
  return (
    valuation.value * (1 + policy.needWeight / (1 + coverage)) -
    player.salary * player.seasons * policy.salaryWeight
  );
}

function packages(a: Candidate[], b: Candidate[]) {
  const sides = (players: Candidate[]) => [
    ...players.map((p) => [p]),
    ...players.flatMap((p, i) => players.slice(i + 1).map((q) => [p, q])),
  ];
  return sides(a)
    .flatMap((left) =>
      sides(b)
        .filter((right) => left.length + right.length <= 4)
        .map((right) => ({ left, right })),
    )
    .filter(
      ({ left, right }) =>
        left.length === 1 || right.length === 1 || (left.length === 2 && right.length === 2),
    );
}

export function tradeProposals(a: Club, b: Club) {
  const result: TradeProposal[] = [];
  // Stable order gives each role a chance before evaluating larger packages.
  const choices = packages(a.candidates, b.candidates).sort(
    (x, y) =>
      x.left.length + x.right.length - y.left.length - y.right.length ||
      JSON.stringify([x.left.map((p) => p.id), x.right.map((p) => p.id)]).localeCompare(
        JSON.stringify([y.left.map((p) => p.id), y.right.map((p) => p.id)]),
      ),
  );
  let rejected = 0;
  let bestRejected: { gainA: number; gainB: number; fromA: string[]; fromB: string[] } | undefined;
  for (const { left, right } of choices.slice(0, policy.packagesPerPair)) {
    const fromA = left.map(({ id }) => id),
      fromB = right.map(({ id }) => id);
    const gainA =
      right.reduce((sum, p) => sum + valueFor(p, a, fromA), 0) -
      left.reduce((sum, p) => sum + valueFor(p, a, fromA), 0) -
      policy.moveCost * right.length;
    const gainB =
      left.reduce((sum, p) => sum + valueFor(p, b, fromB), 0) -
      right.reduce((sum, p) => sum + valueFor(p, b, fromB), 0) -
      policy.moveCost * left.length;
    if (gainA < policy.minimumGain || gainB < policy.minimumGain) {
      rejected++;
      if (
        !bestRejected ||
        Math.min(gainA, gainB) > Math.min(bestRejected.gainA, bestRejected.gainB)
      )
        bestRejected = { gainA, gainB, fromA, fromB };
      continue;
    }
    const key =
      'trade/' +
      createHash('sha256')
        .update(
          JSON.stringify([
            a.guard.seasonId,
            b.guard.seasonId,
            ...(a.guard.kind ? [a.guard.windowRevision, b.guard.windowRevision] : []),
            [...fromA, ...fromB].sort(),
          ]),
        )
        .digest('hex')
        .slice(0, 32);
    result.push({
      key,
      a: a.guard,
      b: b.guard,
      fromA,
      fromB,
      playerRevisions: Object.fromEntries([...left, ...right].map((p) => [p.id, p.revision])),
      evidence: {
        policy: policy.version,
        gainA,
        gainB,
        clubs: [a, b].map((club) => ({
          guard: club.guard,
          classification: club.classification,
          style: club.style,
          policy: club.policy,
          roster: club.roster.map(({ id, role, slot }) => ({ id, role, slot })),
        })),
        players: [...left, ...right].map(
          ({ id, revision, role, slot, salary, seasons, snapshot }) => ({
            id,
            revision,
            role,
            slot,
            salary,
            seasons,
            snapshotKey: snapshot.operationKey,
          }),
        ),
      },
    });
  }
  result.sort(
    (x, y) =>
      Math.min(
        (y.evidence as { gainA: number; gainB: number }).gainA,
        (y.evidence as { gainA: number; gainB: number }).gainB,
      ) -
        Math.min(
          (x.evidence as { gainA: number; gainB: number }).gainA,
          (x.evidence as { gainA: number; gainB: number }).gainB,
        ) || x.key.localeCompare(y.key),
  );
  return {
    proposals: result,
    rejected,
    bestRejected,
    evaluated: Math.min(choices.length, policy.packagesPerPair),
  };
}
