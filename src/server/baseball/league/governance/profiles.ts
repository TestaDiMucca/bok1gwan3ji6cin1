import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import {
  defaultGovernancePolicy,
  presidentApproaches,
  type GovernancePolicy,
  type PresidentApproach,
} from '#models/league/governance';
import {
  defaultNonPlayerPortrait,
  validatedNonPlayerPortrait,
} from '#server/application/management/portraits';
import {
  conflict,
  invalid,
  missing,
  object,
  validateText,
} from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { randomFor } from '#helpers/generation/selection';
import { rosterPlayerName } from '#server/world/seeding/players/localized-player-names';

export function ensurePresident(db: DatabaseSync, leagueId: string) {
  if (db.prepare('SELECT 1 FROM league_governance WHERE league_id=?').get(leagueId)) return;
  db.prepare('INSERT INTO league_governance(league_id,policy) VALUES(?,?)').run(
    leagueId,
    JSON.stringify(defaultGovernancePolicy),
  );
  const id = `president/${leagueId}`;
  const name = rosterPlayerName(randomFor(25, id)).name;
  const approach =
    presidentApproaches[Math.floor(randomFor(25, id + '/approach')() * presidentApproaches.length)];
  db.prepare(
    'INSERT OR IGNORE INTO league_presidents(id,name,portrait,approach) VALUES(?,?,?,?)',
  ).run(id, name, JSON.stringify(defaultNonPlayerPortrait(id)), approach);
  db.prepare('INSERT INTO league_president_appointments(league_id,president_id) VALUES(?,?)').run(
    leagueId,
    id,
  );
}

export function migratePresidents(db: DatabaseSync) {
  for (const row of db
    .prepare("SELECT id FROM leagues WHERE competition_kind='ordinary' ORDER BY id")
    .all())
    ensurePresident(db, String(row.id));
}

export function governancePolicy(db: DatabaseSync, leagueId: string): GovernancePolicy {
  const row = db.prepare('SELECT policy FROM league_governance WHERE league_id=?').get(leagueId);
  return row ? (JSON.parse(String(row.policy)) as GovernancePolicy) : defaultGovernancePolicy;
}

export function readGovernance(db: DatabaseSync, leagueId: string) {
  const row = db
    .prepare(
      `SELECT g.policy,g.revision,a.president_id AS presidentId FROM league_governance g
    LEFT JOIN league_president_appointments a ON a.league_id=g.league_id WHERE g.league_id=?`,
    )
    .get(leagueId);
  if (!row) missing('League governance not found.');
  const presidents = db
    .prepare(
      `SELECT p.id,p.name,a.league_id AS leagueId FROM league_presidents p
      LEFT JOIN league_president_appointments a ON a.president_id=p.id ORDER BY p.name,p.id`,
    )
    .all();
  const versions = db
    .prepare(
      `SELECT v.* FROM league_decision_versions v JOIN league_decisions d ON d.id=v.decision_id
    WHERE d.league_id=? ORDER BY v.revision`,
    )
    .all(leagueId);
  const decisions = db
    .prepare(
      `SELECT id,target_number AS targetNumber,president_id AS presidentId,category,subject,
    policy_version AS policyVersion,evidence,proposal,status,approver,receipt,revision FROM league_decisions
    WHERE league_id=? ORDER BY target_number DESC,category,subject`,
    )
    .all(leagueId)
    .map((d) => ({
      ...d,
      id: String(d.id),
      status: String(d.status),
      revision: Number(d.revision),
      evidence: JSON.parse(String(d.evidence)) as unknown,
      proposal: JSON.parse(String(d.proposal)) as unknown,
      receipt: d.receipt ? (JSON.parse(String(d.receipt)) as unknown) : null,
      versions: versions
        .filter((v) => v.decision_id === d.id)
        .map((v) => ({
          revision: v.revision,
          proposal: JSON.parse(String(v.proposal)) as unknown,
          status: v.status,
          approver: v.approver,
          replacedBy: v.replaced_by,
        })),
    }));
  return {
    policy: JSON.parse(String(row.policy)) as GovernancePolicy,
    revision: Number(row.revision),
    presidentId: row.presidentId,
    presidents,
    decisions,
  };
}

export function readPresidents(db: DatabaseSync) {
  return db
    .prepare(
      `SELECT p.id,p.name,p.portrait,p.approach,p.revision,a.league_id AS leagueId
       FROM league_presidents p LEFT JOIN league_president_appointments a ON a.president_id=p.id
       ORDER BY p.name,p.id`,
    )
    .all()
    .map((president) => ({
      ...president,
      id: String(president.id),
      name: String(president.name),
      portrait: JSON.parse(String(president.portrait)),
      approach: String(president.approach),
      revision: Number(president.revision),
      leagueId: president.leagueId == null ? null : String(president.leagueId),
    }));
}

function parsePolicy(value: unknown): GovernancePolicy {
  const row = object(value);
  for (const key of [
    'autonomy',
    'rules',
    'funding',
    'sponsorship',
    'rulesEnabled',
    'fundingEnabled',
    'sponsorshipEnabled',
  ] as const)
    if (typeof row[key] !== 'boolean') invalid('Choose valid autonomy settings.');
  for (const [key, max] of [
    ['fundingPercent', 5],
    ['leaguePercent', 2],
    ['sponsorshipMax', Number.MAX_SAFE_INTEGER],
  ] as const)
    if (
      typeof row[key] !== 'number' ||
      !Number.isSafeInteger(row[key]) ||
      Number(row[key]) < 0 ||
      Number(row[key]) > max
    )
      invalid('Choose valid decision limits.');
  return row as unknown as GovernancePolicy;
}

export function saveGovernance(db: DatabaseSync, leagueId: string, input: unknown) {
  const row = object(input);
  const policy = parsePolicy(row.policy);
  return inTransaction(db, () => {
    const updated = db
      .prepare(
        'UPDATE league_governance SET policy=?,revision=revision+1 WHERE league_id=? AND revision=?',
      )
      .run(JSON.stringify(policy), leagueId, Number(row.revision));
    if (!updated.changes) conflict('League governance has changed.');
    const previous = db
      .prepare('SELECT president_id FROM league_president_appointments WHERE league_id=?')
      .get(leagueId);
    if (previous && previous.president_id !== row.presidentId)
      db.prepare(
        `UPDATE league_decisions SET status='superseded',receipt=?,revision=revision+1
        WHERE league_id=? AND president_id=? AND status IN ('pending','approved')`,
      ).run(
        JSON.stringify({ reason: 'The president appointment changed.' }),
        leagueId,
        previous.president_id,
      );
    db.prepare('DELETE FROM league_president_appointments WHERE league_id=?').run(leagueId);
    if (row.presidentId) {
      const id = String(row.presidentId);
      if (
        !db.prepare('SELECT 1 FROM league_presidents WHERE id=?').get(id) ||
        db.prepare('SELECT 1 FROM league_president_appointments WHERE president_id=?').get(id)
      )
        conflict('This president is unavailable.');
      db.prepare(
        'INSERT INTO league_president_appointments(league_id,president_id) VALUES(?,?)',
      ).run(leagueId, id);
    }
    return readGovernance(db, leagueId);
  });
}

export function savePresident(db: DatabaseSync, input: unknown, id?: string) {
  const row = object(input);
  const name = validateText(row.name, 'president name');
  if (!presidentApproaches.includes(row.approach as PresidentApproach))
    invalid('Choose a president approach.');
  const key = id ?? randomUUID();
  const portrait =
    row.portrait === undefined
      ? defaultNonPlayerPortrait(key)
      : validatedNonPlayerPortrait(row.portrait);
  if (id) {
    const result = db
      .prepare(
        'UPDATE league_presidents SET name=?,portrait=?,approach=?,revision=revision+1 WHERE id=? AND revision=?',
      )
      .run(name, JSON.stringify(portrait), String(row.approach), id, Number(row.revision));
    if (!result.changes) conflict('The president profile has changed.');
  } else
    db.prepare('INSERT INTO league_presidents(id,name,portrait,approach) VALUES(?,?,?,?)').run(
      key,
      name,
      JSON.stringify(portrait),
      String(row.approach),
    );
  return key;
}
