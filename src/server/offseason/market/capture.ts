import type { DatabaseSync } from 'node:sqlite';
import { marketPolicy } from '#data/offseason/market-policy';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { randomFor } from '#helpers/generation/selection';
import { readCity } from '#server/cities/repository';
import { clubPolicy } from '#server/offseason/windows/repository';
import type { ClubData, TickWindow } from './models.ts';
import { freezeCompletedEvidenceSources } from '#server/offseason/snapshots/evidence';

/** The pool, rosters and revision guards are captured before any offer is settled. */
export function beginTick(db: DatabaseSync, now: number) {
  const clock = db.prepare('SELECT * FROM offseason_clock WHERE id=1').get()!;
  if (clock.active_tick || clock.paused) return;
  const force = Boolean(
    db
      .prepare(
        "SELECT 1 FROM offseason_windows WHERE force_round=1 AND phase IN ('renewing','market') LIMIT 1",
      )
      .get(),
  );
  if (!force && (clock.next_due === null || Number(clock.next_due) > now)) return;
  const tick = Number(clock.sequence) + 1;
  db.prepare(
    "INSERT INTO offseason_ticks(id,started_at,state,policy_version) VALUES(?,?,'collecting',?)",
  ).run(tick, now, marketPolicy.version);
  db.prepare(
    `INSERT INTO offseason_tick_windows(tick_id,season_id,phase,round,revision,draft_revision)
    SELECT ?,w.season_id,w.phase,w.round+1,w.revision,coalesce(d.revision,0) FROM offseason_windows w
    JOIN leagues l ON l.id=w.league_id AND l.archived=0 LEFT JOIN league_drafts d ON d.league_id=w.league_id
    WHERE w.phase IN ('renewing','market') AND (w.force_round=1 OR (w.paused=0 AND w.next_due<=?))`,
  ).run(tick, now);
  if (!db.prepare('SELECT 1 FROM offseason_tick_windows WHERE tick_id=?').get(tick)) {
    db.prepare('DELETE FROM offseason_ticks WHERE id=?').run(tick);
    db.prepare('UPDATE offseason_clock SET next_due=? WHERE id=1').run(
      now + marketPolicy.roundDelayMs,
    );
    return;
  }
  capturePlayers(db, tick);
  captureEvidence(db, tick);
  const windows = db
    .prepare('SELECT * FROM offseason_tick_windows WHERE tick_id=? ORDER BY season_id')
    .all(tick) as unknown as TickWindow[];
  for (const window of windows) captureClubs(db, tick, window);
  db.prepare('UPDATE offseason_clock SET sequence=?,active_tick=? WHERE id=1').run(tick, tick);
  // Keep two pool snapshots; compact offers and receipts remain for audit and retry.
  db.prepare('DELETE FROM offseason_tick_players WHERE tick_id<?').run(tick - 1);
}

function captureEvidence(db: DatabaseSync, tick: number) {
  const people = db
    .prepare('SELECT player_id FROM offseason_tick_players WHERE tick_id=?')
    .all(tick)
    .map((row) => String(row.player_id));
  const evidence = freezeCompletedEvidenceSources(db, people);
  const saveEvidence = db.prepare(
    'UPDATE offseason_tick_players SET evidence=? WHERE tick_id=? AND player_id=?',
  );
  for (const [id, source] of evidence) saveEvidence.run(JSON.stringify(source), tick, id);
}

function capturePlayers(db: DatabaseSync, tick: number) {
  db.prepare(
    `INSERT INTO offseason_tick_players(tick_id,player_id,ordinal,player_revision,role,source_team_id,last_team_id,base,readiness)
    SELECT $tick,p.id,row_number() OVER(ORDER BY p.id),p.revision,p.role,m.team_id,
      (SELECT old.team_id FROM player_memberships old WHERE old.player_id=p.id ORDER BY old.started_at DESC,old.rowid DESC LIMIT 1),p.player,
      CASE WHEN r.player_id IS NOT NULL THEN json_object('readiness',r.readiness,'potential',r.potential,'peak',r.peak,'policyVersion',r.policy_version,'revision',r.revision) END
    FROM players p LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    LEFT JOIN player_readiness r ON r.player_id=p.id WHERE p.retired=0 AND (
      (m.player_id IS NULL AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=p.id AND c.status='active')) OR EXISTS(
        SELECT 1 FROM player_contracts c JOIN season_clubs sc ON sc.team_id=c.team_id
        JOIN offseason_tick_windows w ON w.season_id=sc.season_id AND w.tick_id=$tick AND w.phase='renewing'
        WHERE c.player_id=p.id AND c.team_id=m.team_id AND c.status='active'
          AND (SELECT count(*) FROM contract_season_credits x WHERE x.contract_id=c.id)>=c.seasons))`,
  ).run({ $tick: tick });
}

function captureClubs(db: DatabaseSync, tick: number, window: TickWindow) {
  const teams = db
    .prepare(
      `SELECT t.id,t.revision,t.city_id,b.revision AS budget_revision,s.classification
    FROM season_clubs sc JOIN teams t ON t.id=sc.team_id JOIN club_budgets b ON b.team_id=t.id AND b.closed_reason IS NULL
    JOIN seasons s ON s.id=sc.season_id WHERE sc.season_id=? ORDER BY t.id`,
    )
    .all(window.season_id);
  for (const team of teams) {
    const id = String(team.id);
    const city = team.city_id ? readCity(db, String(team.city_id)) : undefined;
    const roster = db
      .prepare(
        `SELECT p.id,p.role,m.slot,p.player FROM players p JOIN player_memberships m ON m.player_id=p.id
      WHERE m.team_id=? AND m.ended_at IS NULL AND p.retired=0 ORDER BY p.id`,
      )
      .all(id);
    const data: ClubData = {
      classification: team.classification as ClubData['classification'],
      policy: clubPolicy(db, id).policy,
      city: city ? { id: city.id, scene: city.scene, revision: city.revision } : null,
      roster: roster.map((row) => ({
        id: String(row.id),
        role: row.role as 'batter' | 'pitcher',
        slot: Number(row.slot),
        profile: JSON.parse(String(row.player)),
      })),
    };
    const candidates = candidateIds(db, tick, id, window.phase, data);
    db.prepare(
      `INSERT INTO offseason_tick_clubs(tick_id,team_id,season_id,team_revision,budget_revision,data,candidates)
      VALUES(?,?,?,?,?,?,?)`,
    ).run(
      tick,
      id,
      window.season_id,
      team.revision,
      team.budget_revision,
      JSON.stringify(data),
      JSON.stringify(candidates),
    );
  }
}

function candidateIds(
  db: DatabaseSync,
  tick: number,
  teamId: string,
  phase: string,
  data: ClubData,
) {
  if (phase === 'renewing')
    return db
      .prepare(
        'SELECT player_id FROM offseason_tick_players WHERE tick_id=? AND source_team_id=? ORDER BY player_id',
      )
      .all(tick, teamId)
      .map((row) => String(row.player_id));
  const roles = (['batter', 'pitcher'] as const).filter(
    (role) =>
      data.roster.filter((person) => person.role === role).length <
      initialFinancialPolicy.rosterTargets[role],
  );
  if (!roles.length) return [];
  const allowed = JSON.stringify(roles);
  const count = Number(
    db
      .prepare(
        'SELECT count(*) AS n FROM offseason_tick_players WHERE tick_id=? AND source_team_id IS NULL AND role IN (SELECT value FROM json_each(?))',
      )
      .get(tick, allowed)!.n,
  );
  const offset = Math.floor(randomFor(tick, `${teamId}/candidates`)() * Math.max(1, count));
  return db
    .prepare(
      `SELECT player_id FROM offseason_tick_players WHERE tick_id=? AND source_team_id IS NULL AND role IN (SELECT value FROM json_each(?))
    ORDER BY (ordinal+?)%?,player_id LIMIT ?`,
    )
    .all(tick, allowed, offset, Math.max(1, count), marketPolicy.candidateLimit)
    .map((row) => String(row.player_id));
}
