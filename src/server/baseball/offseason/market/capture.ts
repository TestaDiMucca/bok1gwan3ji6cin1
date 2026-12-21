import type { DatabaseSync } from 'node:sqlite';
import { readBurdenBatch } from '#server/baseball/players/time/injury';
import { marketPolicy } from '#data/offseason/market-policy';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { randomFor } from '#helpers/generation/selection';
import { readCity } from '#server/world/cities/repository';
import {
  clubPolicy,
  ensureFrontOfficePolicyRecord,
} from '#server/baseball/offseason/windows/repository';
import { composeFrontOfficePolicy } from '#server/baseball/offseason/front-office/policy';
import {
  readLowerClassExperience,
  isSecondChanceEligible,
} from '#server/baseball/offseason/front-office/experience';
import { farmOrganizationRoot } from '#server/baseball/farms/affiliations/policy';
import {
  privateFarmEvidenceLimit,
  readPrivateFarmPerformance,
  type PrivateFarmPerformance,
} from '#server/baseball/farms/evidence/summaries';
import type { FarmLink } from '#models/farms';
import type { ClubData, TickWindow } from './models.ts';
import { freezeCompletedEvidenceSources } from '#server/baseball/offseason/snapshots/evidence';
import { assignOrganizationDepth } from './organization-depth.ts';
import { awardEffectForCount } from '#server/baseball/awards/modifiers';
import { recordPoolEligibility } from '#server/baseball/offseason/pool/eligibility';
import { marketCohesionCapture } from './cohesion.ts';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import { playerEligibleForTeam } from '#server/baseball/players/ecosystems';

/** The pool, rosters and revision guards are captured before any offer is settled. */
export function beginTick(db: DatabaseSync, now: number) {
  const clock = db.prepare('SELECT * FROM offseason_clock WHERE id=1').get()!;
  if (clock.active_tick || clock.paused) return;
  const force = Boolean(
    db
      .prepare(
        "SELECT 1 FROM offseason_windows WHERE force_round=1 AND (phase='market' OR (phase='renewing' AND round<3)) LIMIT 1",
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
    WHERE (w.phase='market' OR (w.phase='renewing' AND w.round<3)) AND (w.force_round=1 OR (w.paused=0 AND w.next_due<=?))
    AND NOT EXISTS(SELECT 1 FROM player_designations d JOIN season_clubs sc ON sc.team_id=d.team_id
      WHERE sc.season_id=w.season_id AND d.resolved_at IS NULL)`,
  ).run(tick, now);
  if (!db.prepare('SELECT 1 FROM offseason_tick_windows WHERE tick_id=?').get(tick)) {
    db.prepare('DELETE FROM offseason_ticks WHERE id=?').run(tick);
    db.prepare('UPDATE offseason_clock SET next_due=? WHERE id=1').run(
      now + marketPolicy.roundDelayMs,
    );
    return;
  }
  const windows = db
    .prepare('SELECT * FROM offseason_tick_windows WHERE tick_id=? ORDER BY season_id')
    .all(tick) as unknown as TickWindow[];
  const roots = organizationRoots(db, windows);
  assignOrganizationDepth(db, tick, windows, roots, now);
  capturePlayers(db, tick);
  captureEvidence(db, tick);
  const captureCohesion = marketCohesionCapture(db);
  for (const window of windows) captureClubs(db, tick, window, roots, now, captureCohesion);
  for (const window of windows) recordPoolEligibility(db, tick, window);
  claimOrganizationCandidates(db, tick);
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
  const saveBurden = db.prepare(
    'UPDATE offseason_tick_players SET time_burden=? WHERE tick_id=? AND player_id=?',
  );
  for (const [id, burden] of readBurdenBatch(db, people)) saveBurden.run(burden, tick, id);
  const saveEvidence = db.prepare(
    'UPDATE offseason_tick_players SET evidence=? WHERE tick_id=? AND player_id=?',
  );
  for (const [id, source] of evidence) saveEvidence.run(JSON.stringify(source), tick, id);
}

function capturePlayers(db: DatabaseSync, tick: number) {
  db.prepare(
    `WITH last_contract AS (
      SELECT player_id,max(rowid) AS contract_row FROM player_contracts GROUP BY player_id
    )
    INSERT INTO offseason_tick_players(tick_id,player_id,ordinal,player_revision,role,source_team_id,last_team_id,employer_team_id,source_slot,base,readiness,time_overrides)
    SELECT $tick,p.id,row_number() OVER(ORDER BY p.id),p.revision,p.role,m.team_id,
      coalesce(c.team_id,previous.team_id,
        (SELECT old.team_id FROM player_memberships old WHERE old.player_id=p.id ORDER BY old.started_at DESC,old.rowid DESC LIMIT 1)),c.team_id,m.slot,p.player,
      CASE WHEN r.player_id IS NOT NULL THEN json_object('readiness',r.readiness,'potential',r.potential,'peak',r.peak,'policyVersion',r.policy_version,'revision',r.revision) END,coalesce(t.overrides,'{}')
    FROM players p LEFT JOIN player_time t ON t.player_id=p.id LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    LEFT JOIN player_readiness r ON r.player_id=p.id
    LEFT JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
    LEFT JOIN last_contract lc ON lc.player_id=p.id
    LEFT JOIN player_contracts previous ON previous.rowid=lc.contract_row
    WHERE p.retired=0 AND (p.public_known=1 OR (c.player_id IS NOT NULL AND m.player_id IS NOT NULL)) AND (
      (m.player_id IS NULL AND c.player_id IS NULL) OR (c.player_id IS NOT NULL AND EXISTS(
        SELECT 1 FROM season_clubs sc
        JOIN offseason_tick_windows w ON w.season_id=sc.season_id AND w.tick_id=$tick AND w.phase='renewing'
        WHERE sc.team_id=c.team_id
          AND (SELECT count(*) FROM contract_season_credits x WHERE x.contract_id=c.id)>=c.seasons)))`,
  ).run({ $tick: tick });
  const save = db.prepare(
    'UPDATE offseason_tick_players SET award_effect=? WHERE tick_id=? AND player_id=?',
  );
  for (const row of db
    .prepare(
      `SELECT a.player_id,count(*) AS n FROM award_modifiers a
    JOIN offseason_tick_players p ON p.player_id=a.player_id AND p.tick_id=?
    WHERE a.remaining_innings>0 GROUP BY a.player_id`,
    )
    .all(tick))
    save.run(JSON.stringify(awardEffectForCount(Number(row.n))), tick, String(row.player_id));
}

function captureClubs(
  db: DatabaseSync,
  tick: number,
  window: TickWindow,
  roots: ReadonlyMap<string, string>,
  now: number,
  captureCohesion: ReturnType<typeof marketCohesionCapture>,
) {
  const teams = db
    .prepare(
      `SELECT t.id,t.revision,t.city_id,t.style,b.revision AS budget_revision,s.classification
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
    const frontOffice = ensureFrontOfficePolicyRecord(db, id);
    const market = clubPolicy(db, id).policy;
    const data: ClubData = {
      enforcer: readSeasonManager(db, window.season_id, id)?.quirks?.some(
        (q) => q.key === 'enforcer' && q.strength > 0,
      ),
      classification: team.classification as ClubData['classification'],
      style: team.style as ClubData['style'],
      organizationRootId: roots.get(id) ?? id,
      policy: market,
      frontOffice,
      effectiveFrontOffice: composeFrontOfficePolicy(market, frontOffice.quirks),
      city: city ? { id: city.id, scene: city.scene, revision: city.revision } : null,
      roster: roster.map((row) => ({
        id: String(row.id),
        role: row.role as 'batter' | 'pitcher',
        slot: Number(row.slot),
        profile: JSON.parse(String(row.player)),
      })),
    };
    const candidates = candidateIds(db, tick, id, window.phase, data);
    if (data.effectiveFrontOffice?.cohesionPreference) {
      data.cohesion = captureCohesion(tick, id, window.season_id, candidates, data.enforcer);
    }
    const timeZone = String(
      db.prepare('SELECT time_zone FROM farm_settings WHERE singleton=1').get()?.time_zone ?? 'UTC',
    );
    const cutoffYear = Number(
      new Intl.DateTimeFormat('en', { timeZone, year: 'numeric' }).format(now),
    );
    const lowerClassExperience: Record<string, boolean> = {};
    const privateFarmPerformance: Record<string, PrivateFarmPerformance | null> = {};
    for (let offset = 0; offset < candidates.length; offset += privateFarmEvidenceLimit) {
      const shortlist = candidates.slice(offset, offset + privateFarmEvidenceLimit);
      Object.assign(
        lowerClassExperience,
        readLowerClassExperience(db, shortlist, data.classification),
      );
      Object.assign(
        privateFarmPerformance,
        Object.fromEntries(readPrivateFarmPerformance(db, shortlist, cutoffYear)),
      );
    }
    data.lowerClassExperience = lowerClassExperience;
    data.privateEvidenceCutoffYear = cutoffYear;
    data.privateFarmPerformance = privateFarmPerformance;
    if (window.phase === 'renewing') {
      const assignments = db
        .prepare(
          `SELECT DISTINCT t.id,t.revision,l.classification,t.city_id FROM offseason_tick_players p
        JOIN teams t ON t.id=p.source_team_id JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
        WHERE p.tick_id=? AND p.employer_team_id=?`,
        )
        .all(tick, id);
      data.assignmentContexts = Object.fromEntries(
        assignments.map((assignment) => {
          const city = assignment.city_id ? readCity(db, String(assignment.city_id)) : undefined;
          return [
            String(assignment.id),
            {
              classification: assignment.classification as ClubData['classification'],
              revision: Number(assignment.revision),
              city: city ? { id: city.id, scene: city.scene, revision: city.revision } : null,
            },
          ];
        }),
      );
    }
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

function organizationRoots(db: DatabaseSync, windows: readonly TickWindow[]) {
  const teams = new Set(
    windows.flatMap(({ season_id }) =>
      db
        .prepare('SELECT team_id AS id FROM season_clubs WHERE season_id=? ORDER BY team_id')
        .all(season_id)
        .map(({ id }) => String(id)),
    ),
  );
  const links = db
    .prepare(
      'SELECT parent_team_id AS parentTeamId,farm_team_id AS farmTeamId,kind,active FROM club_farm_links',
    )
    .all()
    .map((row) => ({
      parentTeamId: String(row.parentTeamId),
      farmTeamId: String(row.farmTeamId),
      kind: row.kind as FarmLink['kind'],
      active: Boolean(row.active),
    }));
  return new Map(
    [...teams].map((teamId) => [teamId, farmOrganizationRoot(teamId, links) ?? teamId]),
  );
}

function claimOrganizationCandidates(db: DatabaseSync, tick: number) {
  const clubs = db
    .prepare(
      `SELECT c.team_id AS teamId,c.data,c.candidates FROM offseason_tick_clubs c
       JOIN offseason_tick_windows w ON w.tick_id=c.tick_id AND w.season_id=c.season_id
       WHERE c.tick_id=? AND w.phase='market' ORDER BY c.team_id`,
    )
    .all(tick)
    .map((row) => {
      const data = JSON.parse(String(row.data)) as ClubData;
      const counts = {
        batter: data.roster.filter(({ role }) => role === 'batter').length,
        pitcher: data.roster.filter(({ role }) => role === 'pitcher').length,
      };
      return {
        teamId: String(row.teamId),
        rootId: data.organizationRootId ?? String(row.teamId),
        data,
        candidates: new Set(JSON.parse(String(row.candidates)) as string[]),
        deficits: {
          batter: Math.max(0, initialFinancialPolicy.rosterTargets.batter - counts.batter),
          pitcher: Math.max(0, initialFinancialPolicy.rosterTargets.pitcher - counts.pitcher),
        },
      };
    });
  const claims = db.prepare(
    `INSERT OR IGNORE INTO offseason_tick_org_claims(tick_id,root_team_id,player_id,team_id,role,need)
     VALUES(?,?,?,?,?,?)`,
  );
  const candidateIds = new Set(clubs.flatMap(({ candidates }) => [...candidates]));
  const players = new Map(
    db
      .prepare(
        `SELECT player_id AS playerId,role,base,evidence FROM offseason_tick_players
         WHERE tick_id=? AND player_id IN (SELECT value FROM json_each(?))`,
      )
      .all(tick, JSON.stringify([...candidateIds]))
      .map((row) => [String(row.playerId), row]),
  );
  for (const playerId of candidateIds) {
    const row = players.get(playerId);
    const role = row?.role as 'batter' | 'pitcher' | undefined;
    if (!row || !role) continue;
    const base = JSON.parse(String(row.base));
    const groups = new Map<string, typeof clubs>();
    for (const club of clubs) {
      if (!club.candidates.has(playerId) || !club.deficits[role]) continue;
      if (
        club.data.effectiveFrontOffice?.requiresLowerClassExperience &&
        !isSecondChanceEligible(base, club.data.lowerClassExperience?.[playerId] ?? false)
      )
        continue;
      const group = groups.get(club.rootId) ?? [];
      group.push(club);
      groups.set(club.rootId, group);
    }
    for (const [rootId, eligible] of groups) {
      const selected = eligible.sort(
        (a, b) => b.deficits[role] - a.deficits[role] || a.teamId.localeCompare(b.teamId),
      )[0];
      claims.run(tick, rootId, playerId, selected.teamId, role, `${role}-coverage`);
    }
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
        'SELECT player_id FROM offseason_tick_players WHERE tick_id=? AND employer_team_id=? ORDER BY player_id',
      )
      .all(tick, teamId)
      .map((row) => String(row.player_id))
      .filter((playerId) => playerEligibleForTeam(db, playerId, teamId));
  const roles = (['batter', 'pitcher'] as const).filter(
    (role) =>
      data.roster.filter((person) => person.role === role).length <
      initialFinancialPolicy.rosterTargets[role],
  );
  if (!roles.length) return [];
  return sampleMarketCandidates(db, tick, teamId, roles);
}

export function sampleMarketCandidates(
  db: DatabaseSync,
  tick: number,
  teamId: string,
  roles: readonly ('batter' | 'pitcher')[],
) {
  const allowed = JSON.stringify(roles);
  const eligible = `tick_id=? AND source_team_id IS NULL AND role IN (SELECT value FROM json_each(?))
    AND EXISTS(SELECT 1 FROM player_ecosystems e JOIN team_ecosystems t ON t.ecosystem=e.ecosystem
      WHERE e.player_id=offseason_tick_players.player_id AND t.team_id=?)`;
  const count = Number(
    db
      .prepare(`SELECT count(*) AS n FROM offseason_tick_players WHERE ${eligible}`)
      .get(tick, allowed, teamId)!.n,
  );
  const offset = Math.floor(randomFor(tick, `${teamId}/candidates`)() * Math.max(1, count));
  return db
    .prepare(
      `SELECT player_id FROM offseason_tick_players WHERE ${eligible}
    ORDER BY (ordinal+?)%?,player_id LIMIT ?`,
    )
    .all(tick, allowed, teamId, offset, Math.max(1, count), marketPolicy.candidateLimit)
    .map((row) => String(row.player_id));
}
