import type { DatabaseSync } from 'node:sqlite';
import { conflict, invalid, object } from '#server/application/management/errors';
import { governancePolicy } from './profiles.ts';

export const governanceVersion = 'president-v1';
export interface FundingChange {
  teamId: string;
  ordinal: number;
  base: number;
  adjustment: number;
}
export interface SponsorChange {
  teamId: string;
  ordinal: number;
  businessId: string;
  amount: number;
}

export function decisionPermitted(db: DatabaseSync, decision: Record<string, unknown>) {
  const policy = governancePolicy(db, String(decision.league_id));
  const category = String(decision.category) as 'rules' | 'funding' | 'sponsorship';
  const enabled = (category + 'Enabled') as
    'rulesEnabled' | 'fundingEnabled' | 'sponsorshipEnabled';
  return Boolean(
    policy[enabled] &&
    (decision.approver !== governanceVersion || (policy.autonomy && policy[category])),
  );
}

export function validateFundingProposal(
  db: DatabaseSync,
  leagueId: string,
  target: number,
  baseFor: (team: string) => number | null,
) {
  const row = db
    .prepare(
      `SELECT d.*,f.snapshot FROM league_funding_proposals f
    JOIN league_decisions d ON d.id=f.decision_id WHERE f.league_id=? AND f.target_number=?
      AND d.status='approved'`,
    )
    .get(leagueId, target);
  if (!row) return;
  const appointed = db
    .prepare('SELECT president_id FROM league_president_appointments WHERE league_id=?')
    .get(leagueId);
  const snapshot = JSON.parse(String(row.snapshot)) as FundingChange[];
  const policy = governancePolicy(db, leagueId);
  const total = snapshot.reduce((n, c) => n + c.base, 0);
  const absolute = snapshot.reduce((n, c) => n + Math.abs(c.adjustment), 0);
  if (
    appointed?.president_id !== row.president_id ||
    !decisionPermitted(db, row) ||
    absolute > Math.floor((total * policy.leaguePercent) / 100) ||
    snapshot.some(
      (c) =>
        baseFor(c.teamId) !== c.base ||
        Math.abs(c.adjustment) > Math.floor((c.base * policy.fundingPercent) / 100) ||
        Boolean(
          db
            .prepare(
              'SELECT 1 FROM club_season_allocations WHERE team_id=? AND club_season_ordinal=?',
            )
            .get(c.teamId, c.ordinal),
        ),
    )
  ) {
    finishDecision(db, String(row.id), 'superseded', {
      reason: 'Funding inputs or authority changed.',
    });
  }
}

export function finishDecision(
  db: DatabaseSync,
  id: string,
  status: 'applied' | 'expired' | 'superseded',
  receipt: unknown,
) {
  db.prepare(
    `UPDATE league_decisions SET status=?,receipt=?,revision=revision+1
    WHERE id=? AND status IN ('pending','approved')`,
  ).run(status, JSON.stringify(receipt), id);
}

export function approvedDecisions(
  db: DatabaseSync,
  leagueId: string,
  target: number,
  category: string,
) {
  return db
    .prepare(
      `SELECT d.* FROM league_decisions d JOIN league_president_appointments a
    ON a.league_id=d.league_id AND a.president_id=d.president_id
    WHERE d.league_id=? AND d.target_number=? AND d.category=? AND d.status='approved'
    ORDER BY d.subject`,
    )
    .all(leagueId, target, category);
}

export function decideProposal(db: DatabaseSync, id: string, input: unknown, actor: string) {
  const row = object(input);
  if (row.action !== 'approve' && row.action !== 'reject') invalid('Choose an approval action.');
  const decision = db.prepare('SELECT * FROM league_decisions WHERE id=?').get(id);
  if (
    !decision ||
    !['pending', 'approved'].includes(String(decision.status)) ||
    Number(decision.revision) !== Number(row.revision)
  )
    conflict('The proposal has changed.');
  if (row.action === 'approve') {
    if (
      db
        .prepare('SELECT 1 FROM seasons WHERE league_id=? AND number>=? AND schedule_published=1')
        .get(String(decision.league_id), Number(decision.target_number))
    )
      conflict('This season has already been published.');
    const current = db
      .prepare('SELECT president_id FROM league_president_appointments WHERE league_id=?')
      .get(String(decision.league_id));
    if (current?.president_id !== decision.president_id) conflict('The appointment has changed.');
    const policy = governancePolicy(db, String(decision.league_id));
    const enabled = (decision.category + 'Enabled') as
      'rulesEnabled' | 'fundingEnabled' | 'sponsorshipEnabled';
    if (!policy[enabled]) conflict('This decision category is disabled.');
  }
  db.prepare('UPDATE league_decisions SET status=?,approver=?,revision=revision+1 WHERE id=?').run(
    row.action === 'approve' ? 'approved' : 'rejected',
    actor,
    id,
  );
}

export function fundingAdjustment(db: DatabaseSync, teamId: string, ordinal: number, base: number) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='league_funding_proposals'").get())
    return 0;
  const rows = db
    .prepare(
      `SELECT d.*,f.snapshot FROM league_funding_proposals f
    JOIN league_decisions d ON d.id=f.decision_id JOIN league_president_appointments a
      ON a.league_id=d.league_id AND a.president_id=d.president_id
    WHERE d.status='approved'`,
    )
    .all();
  for (const row of rows) {
    const snapshot = JSON.parse(String(row.snapshot)) as FundingChange[];
    const change = snapshot.find((c) => c.teamId === teamId && c.ordinal === ordinal);
    if (!change) continue;
    const policy = governancePolicy(db, String(row.league_id));
    const total = snapshot.reduce((sum, c) => sum + c.base, 0);
    const absolute = snapshot.reduce((sum, c) => sum + Math.abs(c.adjustment), 0);
    if (
      !decisionPermitted(db, row) ||
      change.base !== base ||
      Math.abs(change.adjustment) > Math.floor((base * policy.fundingPercent) / 100) ||
      absolute > Math.floor((total * policy.leaguePercent) / 100)
    ) {
      finishDecision(db, String(row.id), 'superseded', {
        reason: 'Funding inputs or limits changed.',
      });
      return 0;
    }
    return change.adjustment;
  }
  return 0;
}

export function approvedSponsorship(db: DatabaseSync, teamId: string, ordinal: number) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='league_decisions'").get())
    return undefined;
  const rows = db
    .prepare(
      `SELECT d.* FROM league_decisions d
    JOIN league_president_appointments a ON a.league_id=d.league_id AND a.president_id=d.president_id
    WHERE d.category='sponsorship' AND d.subject=? AND d.status='approved'`,
    )
    .all(teamId);
  for (const row of rows) {
    const proposal = JSON.parse(String(row.proposal)) as SponsorChange;
    if (proposal.ordinal === ordinal && !decisionPermitted(db, row)) {
      finishDecision(db, String(row.id), 'superseded', {
        reason: 'Sponsorship authority changed.',
      });
      continue;
    }
    if (proposal.ordinal === ordinal)
      return {
        ...proposal,
        id: String(row.id),
        maximum: governancePolicy(db, String(row.league_id)).sponsorshipMax,
      };
  }
  return undefined;
}
