import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { conflict, missing } from '#server/application/management/errors';
import { pairingIssue, readDraft, writeDraft } from '#server/application/management/leagues/drafts';
import { closeClubFinance } from '#server/baseball/offseason/finance/maintenance';
import { releaseContract } from '#server/baseball/offseason/finance/ledger';
import {
  associatePlayer,
  assignContractedPlayer,
  detachPrivatePlayer,
} from '#server/baseball/players/memberships';
import { headlineTitle, teamLink, writeHeadline } from '#server/world/news/headlines';
import type { ManagedClosure } from '#models/management';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';
import { recordMarketActivity } from '#server/baseball/offseason/pool/report';

export type ClosureTarget = 'team' | 'league';
export type ClosureWrite =
  | { kind: 'schedule'; target: ClosureTarget; id: string; revision: number; now: number }
  | { kind: 'cancel'; id: string; revision: number }
  | { kind: 'process'; now: number };

export function readClosure(
  db: DatabaseSync,
  target: ClosureTarget,
  id: string,
): ManagedClosure | undefined {
  return db
    .prepare(
      `SELECT c.id,c.revision,s.number AS season,c.state FROM season_closures c
    JOIN seasons s ON s.id=c.season_id WHERE c.target_kind=? AND c.target_id=?
    AND c.state IN ('pending','committed')`,
    )
    .get(target, id) as unknown as ManagedClosure | undefined;
}

export function hasPendingClosure(db: DatabaseSync, leagueId: string): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM season_closures c JOIN seasons s ON s.id=c.season_id
    WHERE s.league_id=? AND c.state='pending' LIMIT 1`,
      )
      .get(leagueId),
  );
}

export function applyClosureWrite(db: DatabaseSync, command: ClosureWrite) {
  if (command.kind === 'schedule') {
    const { target, id, revision, now } = command;
    const subject =
      target === 'team'
        ? db
            .prepare(
              `SELECT t.revision,l.id AS leagueId,l.archived FROM teams t JOIN divisions d ON d.id=t.division_id
          JOIN leagues l ON l.id=d.league_id WHERE t.id=? AND l.competition_kind='ordinary'`,
            )
            .get(id)
        : db
            .prepare(
              "SELECT revision,id AS leagueId,archived FROM leagues WHERE id=? AND competition_kind='ordinary'",
            )
            .get(id);
    if (!subject) missing('Club or league not found.');
    if (subject.revision !== revision || subject.archived || readClosure(db, target, id))
      conflict();
    const season = db
      .prepare(
        `SELECT id FROM seasons WHERE league_id=? AND schedule_published=1
      ORDER BY number DESC LIMIT 1`,
      )
      .get(subject.leagueId!);
    if (
      !season ||
      (target === 'team' &&
        !db
          .prepare('SELECT 1 FROM season_clubs WHERE season_id=? AND team_id=?')
          .get(season.id!, id))
    )
      conflict('Only published season participants can schedule closure.');
    db.prepare(
      `INSERT INTO season_closures(id,target_kind,target_id,season_id,state,requested_at,reason)
      VALUES(?,?,?,?,'pending',?,'administrative closure')`,
    ).run(randomUUID(), target, id, season.id!, now);
    return;
  }
  if (command.kind === 'cancel') {
    const result = db
      .prepare(
        `UPDATE season_closures SET state='cancelled',revision=revision+1
      WHERE id=? AND revision=? AND state='pending'`,
      )
      .run(command.id, command.revision);
    if (!result.changes) conflict('This closure is no longer pending.');
    return;
  }
  const pending = db
    .prepare(
      `SELECT c.*,s.league_id FROM season_closures c JOIN seasons s ON s.id=c.season_id
    JOIN season_playoffs p ON p.season_id=s.id WHERE c.state='pending' AND p.champion_team_id IS NOT NULL
    ORDER BY c.requested_at,c.id`,
    )
    .all();
  for (const closure of pending) commitClosure(db, closure, command.now);
}

export function readyClosures(db: DatabaseSync): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM season_closures c JOIN season_playoffs p ON p.season_id=c.season_id
    WHERE c.state='pending' AND p.champion_team_id IS NOT NULL LIMIT 1`,
      )
      .get(),
  );
}

function commitClosure(db: DatabaseSync, row: Record<string, unknown>, now: number) {
  if (
    !db.prepare("SELECT 1 FROM season_closures WHERE id=? AND state='pending'").get(String(row.id))
  )
    return;
  const leagueId = String(row.league_id),
    targetId = String(row.target_id);
  if (db.prepare('SELECT archived FROM leagues WHERE id=?').get(leagueId)?.archived) {
    db.prepare(
      "UPDATE season_closures SET state='committed',closed_at=?,revision=revision+1 WHERE id=?",
    ).run(now, String(row.id));
    return;
  }
  const league = row.target_kind === 'league';
  const teams = league
    ? db
        .prepare(
          'SELECT t.id,t.name FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id=?',
        )
        .all(leagueId)
    : db.prepare('SELECT id,name FROM teams WHERE id=?').all(targetId);
  const ids = teams.map(({ id }) => String(id));
  if (!ids.length) throw new Error('A closure has no clubs.');
  const marks = ids.map(() => '?').join(',');
  const farms = db
    .prepare(
      `SELECT farm_team_id AS id,kind FROM club_farm_links
    WHERE parent_team_id IN (${marks}) AND active=1`,
    )
    .all(...ids);
  const automatic = farms.filter(({ kind }) => kind === 'automatic').map(({ id }) => String(id));
  const closing = [...new Set([...ids, ...automatic])];
  if (hasFrozenRoster(db, closing)) return;
  const assigned = db
    .prepare(
      `SELECT DISTINCT m.team_id FROM player_memberships m JOIN player_contracts c
    ON c.player_id=m.player_id AND c.status='active' WHERE m.ended_at IS NULL
    AND c.team_id IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(closing))
    .map((r) => String(r.team_id));
  if (hasFrozenRoster(db, assigned)) return;
  db.prepare(
    `UPDATE club_farm_links SET active=0,revision=revision+1
    WHERE active=1 AND (parent_team_id IN (${marks}) OR farm_team_id IN (${marks}))`,
  ).run(...ids, ...ids);
  db.prepare(
    `UPDATE farm_provisioning SET status='blocked',blocked_reason='Parent club closed',revision=revision+1
    WHERE parent_team_id IN (${marks})`,
  ).run(...ids);
  const farmCleanup = Number(
    db
      .prepare(
        `SELECT count(*) AS n FROM player_memberships
    WHERE ended_at IS NULL AND team_id IN (SELECT value FROM json_each(?))`,
      )
      .get(JSON.stringify(automatic))!.n,
  );
  closePeople(db, closing, String(row.id), now);
  recordMarketActivity(db, String(row.season_id), `closure/${row.id}`, 'closure');
  recordMarketActivity(db, String(row.season_id), `closure/${row.id}`, 'farm-cleanup', farmCleanup);
  for (const id of closing)
    if (
      !db
        .prepare('SELECT 1 FROM club_budgets WHERE team_id=? AND closed_reason IS NOT NULL')
        .get(id)
    )
      closeClubFinance(db, id, 'season-end-closure', now);
  if (league) {
    db.prepare('UPDATE leagues SET archived=1,revision=revision+1 WHERE id=?').run(leagueId);
    db.prepare(
      `UPDATE offseason_windows SET phase='published',paused=1,revision=revision+1,next_due=NULL,
      blocked_reason='League closed.' WHERE league_id=?`,
    ).run(leagueId);
  } else {
    const { draft, revision } = readDraft(db, leagueId);
    writeDraft(db, leagueId, revision, {
      ...draft,
      divisions: draft.divisions.map((d) => ({
        ...d,
        teams: d.teams.filter((t) => t.id !== targetId),
      })),
    });
  }
  unlinkNextSeason(db, leagueId, league);
  db.prepare(
    "UPDATE season_closures SET state='committed',closed_at=?,revision=revision+1 WHERE id=? AND state='pending'",
  ).run(now, String(row.id));
  const name = league
    ? String(db.prepare('SELECT name FROM leagues WHERE id=?').get(leagueId)!.name)
    : String(teams[0].name);
  writeHeadline(db, {
    id: `closure/${row.id}`,
    kind: 'closure',
    teamId: ids[0],
    leagueId,
    seasonId: String(row.season_id),
    now,
    title: league
      ? headlineTitle('leagueClosure', String(row.id), { league: name })
      : headlineTitle('teamClosure', String(row.id), { team: name }),
    links: [teamLink(ids[0], String(teams[0].name))],
  });
}

function closePeople(db: DatabaseSync, closing: readonly string[], closureId: string, now: number) {
  const ids = JSON.stringify(closing);
  const people = db
    .prepare(
      `SELECT DISTINCT p.id,p.public_known,m.team_id,c.team_id AS employer
     FROM players p LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
     LEFT JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
     WHERE m.team_id IN (SELECT value FROM json_each(?)) OR c.team_id IN (SELECT value FROM json_each(?))`,
    )
    .all(ids, ids);
  for (const person of people) {
    const id = String(person.id);
    const assigned = person.team_id == null ? null : String(person.team_id);
    const employer = person.employer == null ? null : String(person.employer);
    const release = employer !== null && closing.includes(employer);
    const key = `closure/${closureId}/${id}`;
    if (!person.public_known) {
      if (release) releaseContract(db, id, key, now, 'closure', false);
      if (assigned && (release || closing.includes(assigned))) detachPrivatePlayer(db, id, now);
    } else if (assigned && (release || closing.includes(assigned))) {
      if (employer && !release) assignContractedPlayer(db, id, null, undefined, employer, now);
      else associatePlayer(db, id, null, undefined, now);
    } else if (release) releaseContract(db, id, key, now, 'closure');
  }
}

function unlinkNextSeason(db: DatabaseSync, leagueId: string, closingLeague: boolean) {
  if (!closingLeague && !pairingIssue(db, leagueId)) return;
  const ids = db
    .prepare(
      `SELECT ? AS id UNION SELECT league_id FROM league_drafts
    WHERE json_extract(configuration,'$.partner')=?
    UNION SELECT p.league_id FROM seasons s JOIN seasons p ON p.id=s.partner_season_id
    WHERE s.league_id=?`,
    )
    .all(leagueId, leagueId, leagueId);
  for (const { id } of ids) {
    const { draft, revision } = readDraft(db, String(id));
    if (draft.partner === leagueId || (id === leagueId && draft.partner))
      writeDraft(db, String(id), revision, { ...draft, partner: '' });
  }
}
