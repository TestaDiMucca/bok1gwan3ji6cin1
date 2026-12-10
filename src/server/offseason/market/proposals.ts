import type { DatabaseSync } from 'node:sqlite';
import type { Position, LineupPlayer } from '#models/exhibition';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import { marketPolicy } from '#data/offseason/market-policy';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { cityAffinity } from '#helpers/city-affinity';
import { projectGameSkills } from '#server/players/readiness/policy';
import {
  materializeFrozenEvidence,
  type CompletedEvidence,
  type FrozenEvidenceSource,
} from '#server/offseason/snapshots/evidence';
import { createPreferences } from '#server/offseason/evaluation/preferences';
import {
  evaluatePlayer,
  reservationSalary,
  shouldRenew,
} from '#server/offseason/evaluation/valuation';
import type { RoleNeed } from '#server/offseason/evaluation/models';
import { affordableSalary } from '#server/offseason/finance/ledger';
import { reserveOffer } from '#server/offseason/finance/operations';
import { signingOrdinal } from '#server/offseason/finance/ordinals';
import type { Candidate, ClubData, TickClub, TickPlayer, TickWindow, Proposal } from './models.ts';

/** Evaluate a bounded batch against the captured pool, never the live readiness row. */
export function collectClub(db: DatabaseSync, club: TickClub) {
  const data = JSON.parse(club.data) as ClubData;
  const ids = JSON.parse(club.candidates) as string[];
  const window = db
    .prepare('SELECT * FROM offseason_tick_windows WHERE tick_id=? AND season_id=?')
    .get(club.tick_id, club.season_id) as unknown as TickWindow;
  const evaluated = JSON.parse(club.evaluated) as Candidate[];
  const next = ids.slice(club.cursor, club.cursor + marketPolicy.evaluationBatchSize);
  for (const id of next) {
    const candidate = evaluateCandidate(db, club, data, window, id);
    if (candidate) evaluated.push(candidate);
  }
  const cursor = club.cursor + next.length;
  const ranked = evaluated.sort(
    (a, b) =>
      b.valuation.value - a.valuation.value ||
      a.snapshot.playerId.localeCompare(b.snapshot.playerId),
  );
  const keep = window.phase === 'renewing' ? ranked : ranked.slice(0, marketPolicy.shortlistLimit);
  db.prepare(
    'UPDATE offseason_tick_clubs SET cursor=?,evaluated=? WHERE tick_id=? AND team_id=?',
  ).run(cursor, JSON.stringify(keep), club.tick_id, club.team_id);
  if (cursor < ids.length) return;
  if (validClub(db, club, window)) reserveCandidates(db, club, window, keep);
  db.prepare(
    "UPDATE offseason_tick_clubs SET collected=1,evaluated='[]',budget_revision=(SELECT revision FROM club_budgets WHERE team_id=?) WHERE tick_id=? AND team_id=?",
  ).run(club.team_id, club.tick_id, club.team_id);
}

export function validClub(db: DatabaseSync, club: TickClub, window: TickWindow) {
  const current = db
    .prepare(
      `SELECT w.revision,w.paused,w.force_round,coalesce(d.revision,0) AS draft_revision,t.revision AS team_revision,
    b.revision AS budget_revision,l.archived,c.id AS city_id,c.revision AS city_revision FROM offseason_windows w JOIN leagues l ON l.id=w.league_id
    LEFT JOIN league_drafts d ON d.league_id=w.league_id JOIN teams t ON t.id=? JOIN club_budgets b ON b.team_id=t.id
    LEFT JOIN world_cities c ON c.id=t.city_id
    WHERE w.season_id=?`,
    )
    .get(club.team_id, window.season_id);
  const city = (JSON.parse(club.data) as ClubData).city;
  return Boolean(
    current &&
    !current.archived &&
    (!current.paused || current.force_round) &&
    current.revision === window.revision &&
    current.draft_revision === window.draft_revision &&
    current.team_revision === club.team_revision &&
    current.budget_revision === club.budget_revision &&
    (!city || (current.city_id === city.id && current.city_revision === city.revision)),
  );
}

function evaluateCandidate(
  db: DatabaseSync,
  club: TickClub,
  data: ClubData,
  window: TickWindow,
  id: string,
): Candidate | null {
  const row = db
    .prepare('SELECT * FROM offseason_tick_players WHERE tick_id=? AND player_id=?')
    .get(club.tick_id, id) as unknown as TickPlayer;
  const base = JSON.parse(row.base),
    readiness = row.readiness ? JSON.parse(row.readiness) : null;
  const evidence = candidateEvidence(db, club, row, id);
  const snapshot: Candidate['snapshot'] = {
    version: 1,
    operationKey: `tick/${club.tick_id}`,
    playerId: id,
    teamId: club.team_id,
    role: row.role,
    playerRevision: row.player_revision,
    teamRevision: club.team_revision,
    base,
    projected: projectGameSkills(base, readiness?.readiness ?? 0),
    readiness,
    affinity: {
      player: { hometown: base.hometown, birthplace: base.birthplace, interests: base.interests },
      city: data.city,
      value: data.city ? cityAffinity(base, data.city) : { hometown: false, scene: 0 },
    },
    evidence,
  };
  const needs = roleNeeds(data, row, window.phase);
  const valuations = needs
    .map((need) => ({ need, valuation: evaluatePlayer(snapshot, need) }))
    .filter((v) => v.valuation.legal);
  valuations.sort((a, b) => b.valuation.value - a.valuation.value);
  const best = valuations[0];
  if (!best || (window.phase === 'renewing' && !shouldRenew(best.valuation, data.policy)))
    return null;
  const preferences = playerPreferences(db, id);
  return {
    snapshot,
    ...best,
    preferences,
    lastTeamId: row.last_team_id,
    reservationSalary: reservationSalary(snapshot),
  };
}

function candidateEvidence(
  db: DatabaseSync,
  club: TickClub,
  row: TickPlayer,
  id: string,
): CompletedEvidence | null {
  const source = row.evidence
    ? (JSON.parse(row.evidence) as FrozenEvidenceSource | CompletedEvidence | null)
    : null;
  if (!source) return null;
  if ('sample' in source) return source as CompletedEvidence;
  const evidence = materializeFrozenEvidence(db, id, source);
  db.prepare('UPDATE offseason_tick_players SET evidence=? WHERE tick_id=? AND player_id=?').run(
    JSON.stringify(evidence),
    club.tick_id,
    id,
  );
  return evidence;
}

function roleNeeds(data: ClubData, player: TickPlayer, phase: string): RoleNeed[] {
  const context = { classification: data.classification, clubPolicy: data.policy };
  const current = data.roster.find((p) => p.id === player.player_id);
  if (phase === 'renewing' && current)
    return [
      {
        ...context,
        role:
          current.role === 'batter'
            ? current.slot <= 9
              ? 'lineup'
              : 'bench'
            : current.slot <= 5
              ? 'rotation'
              : 'bullpen',
        need: data.policy.continuity,
      },
    ];
  const batters = data.roster.filter((p) => p.role === 'batter'),
    pitchers = data.roster.filter((p) => p.role === 'pitcher');
  const positions: Position[] = ['C', 'SS', 'CF', '2B', '3B', '1B', 'LF', 'RF'];
  const missing = positions.find(
    (position) =>
      !data.roster.some((p) => {
        const profile =
          p.role === 'batter'
            ? p.profile
            : p.profile.twoWay?.role === 'batter'
              ? { ...p.profile, ...p.profile.twoWay }
              : null;
        return profile && canCover(withTrainedPositions(profile as LineupPlayer), position);
      }),
  );
  const needs: RoleNeed[] = [];
  if (player.role === 'batter' && batters.length < initialFinancialPolicy.rosterTargets.batter)
    needs.push({
      ...context,
      role: batters.length < 9 ? 'lineup' : 'bench',
      position: missing,
      need: missing ? 1 : 0.7,
    });
  if (player.role === 'pitcher' && pitchers.length < initialFinancialPolicy.rosterTargets.pitcher)
    needs.push({
      ...context,
      role: pitchers.length < 5 ? 'rotation' : 'bullpen',
      need: pitchers.length < 5 ? 1 : 0.7,
    });
  return needs;
}

function playerPreferences(db: DatabaseSync, id: string): Candidate['preferences'] {
  const existing = db
    .prepare('SELECT policy_version,preferences FROM player_market_preferences WHERE player_id=?')
    .get(id);
  if (existing?.policy_version === marketPolicy.version)
    return JSON.parse(String(existing.preferences));
  const preferences = createPreferences(id, 0);
  db.prepare(
    `INSERT INTO player_market_preferences(player_id,policy_version,preferences) VALUES(?,?,?)
    ON CONFLICT(player_id) DO UPDATE SET policy_version=excluded.policy_version,preferences=excluded.preferences`,
  ).run(id, marketPolicy.version, JSON.stringify(preferences));
  return preferences;
}

function reserveCandidates(
  db: DatabaseSync,
  club: TickClub,
  window: TickWindow,
  candidates: Candidate[],
) {
  for (const candidate of candidates) {
    const person = db
      .prepare('SELECT revision,retired FROM players WHERE id=?')
      .get(candidate.snapshot.playerId);
    if (!person || person.retired || person.revision !== candidate.snapshot.playerRevision)
      continue;
    const ordinal = signingOrdinal(db, club.team_id),
      id = `market/${window.season_id}/${window.phase}/${window.round}/${club.tick_id}/${club.team_id}/${candidate.snapshot.playerId}`;
    const seasons = candidate.valuation.seasons;
    const salary = Math.min(
      candidate.valuation.salaryAnchor,
      affordableSalary(db, club.team_id, ordinal, seasons, candidate.snapshot.playerId),
    );
    if (salary < marketPolicy.minimumSalary) continue;
    const revision = Number(
      db.prepare('SELECT revision FROM club_budgets WHERE team_id=?').get(club.team_id)!.revision,
    );
    const snapshot = { ...candidate.snapshot, operationKey: id };
    db.prepare(
      'INSERT INTO offseason_player_snapshots(operation_key,player_id,team_id,snapshot) VALUES(?,?,?,?) ON CONFLICT DO NOTHING',
    ).run(id, snapshot.playerId, club.team_id, JSON.stringify(snapshot));
    reserveOffer(
      db,
      snapshot.playerId,
      club.team_id,
      { operationKey: id, salary, seasons, source: 'automatic-market' },
      revision,
    );
    const data = JSON.parse(club.data) as ClubData;
    const slot =
      1 +
      Math.max(
        candidate.snapshot.role === 'batter' ? 9 : 5,
        ...data.roster.filter((p) => p.role === candidate.snapshot.role).map((p) => p.slot),
      );
    const proposal: Proposal = {
      id,
      teamId: club.team_id,
      playerId: snapshot.playerId,
      playerRevision: snapshot.playerRevision,
      teamRevision: club.team_revision,
      budgetRevision: revision + 1,
      draftRevision: window.draft_revision,
      windowRevision: window.revision,
      slot,
      salary,
      seasons,
      classification: data.classification,
      opportunity: candidate.valuation.opportunity,
      fit: candidate.valuation.fit,
      affinity: snapshot.affinity.value,
      continuity: candidate.lastTeamId === club.team_id,
      reservationSalary: candidate.reservationSalary ?? reservationSalary(candidate.snapshot),
      preferences: candidate.preferences,
    };
    db.prepare(
      'INSERT INTO offseason_proposals(id,tick_id,season_id,team_id,player_id,phase,data) VALUES(?,?,?,?,?,?,?)',
    ).run(
      id,
      club.tick_id,
      window.season_id,
      club.team_id,
      snapshot.playerId,
      window.phase,
      JSON.stringify(proposal),
    );
    db.prepare(
      `INSERT INTO offseason_valuations(player_id,team_id,policy_version,evidence) VALUES(?,?,?,?)
      ON CONFLICT(player_id,team_id,policy_version) DO UPDATE SET evidence=excluded.evidence`,
    ).run(
      snapshot.playerId,
      club.team_id,
      marketPolicy.version,
      JSON.stringify(candidate.valuation),
    );
    if (window.phase === 'market') break;
  }
}
