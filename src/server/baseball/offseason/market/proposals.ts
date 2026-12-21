import type { DatabaseSync } from 'node:sqlite';
import { frozenAwardEffect } from '#server/baseball/awards/modifiers';
import type { Position, LineupPlayer } from '#models/exhibition';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import { marketPolicy } from '#data/offseason/market-policy';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { cityAffinity } from '#helpers/city-affinity';
import { projectGameSkills } from '#server/baseball/players/readiness/policy';
import { projectTimeSkills } from '#server/baseball/players/time/projection';
import {
  materializeFrozenEvidence,
  type CompletedEvidence,
  type FrozenEvidenceSource,
} from '#server/baseball/offseason/snapshots/evidence';
import { createPreferences } from '#server/baseball/offseason/evaluation/preferences';
import {
  evaluatePlayer,
  reservationSalary,
  shouldRenew,
} from '#server/baseball/offseason/evaluation/valuation';
import type { RoleNeed } from '#server/baseball/offseason/evaluation/models';
import { affordableSalary } from '#server/baseball/offseason/finance/ledger';
import { reserveOffer } from '#server/baseball/offseason/finance/operations';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { contractBuckets } from '#server/baseball/offseason/finance/allocation';
import { budgetForClubSeason } from '#server/baseball/offseason/finance/funding';
import { isSecondChanceEligible } from '#server/baseball/offseason/front-office/experience';
import { composeFrontOfficePolicy } from '#server/baseball/offseason/front-office/policy';
import { firstOpenRosterSlot } from '#server/baseball/players/roster-slots';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { candidateCohesion, cohesionRankingShare, cohesionRenewalFit } from './cohesion.ts';
import type {
  Candidate,
  ClubData,
  MarketDecisionObserver,
  TickClub,
  TickPlayer,
  TickWindow,
  Proposal,
} from './models.ts';

/** Evaluate a bounded batch against the captured pool, never the live readiness row. */
export function collectClub(db: DatabaseSync, club: TickClub, observer?: MarketDecisionObserver) {
  const data = JSON.parse(club.data) as ClubData;
  const ids = JSON.parse(club.candidates) as string[];
  const window = db
    .prepare('SELECT * FROM offseason_tick_windows WHERE tick_id=? AND season_id=?')
    .get(club.tick_id, club.season_id) as unknown as TickWindow;
  const evaluated = JSON.parse(club.evaluated) as Candidate[];
  const next = ids.slice(club.cursor, club.cursor + marketPolicy.evaluationBatchSize);
  for (const id of next) {
    const candidate = evaluateCandidate(db, club, data, window, id, observer);
    if (candidate) evaluated.push(candidate);
  }
  const cursor = club.cursor + next.length;
  const ranked = evaluated
    .map((candidate) => ({ candidate, rank: rankValue(candidate, data) }))
    .sort(
      (a, b) =>
        b.rank - a.rank ||
        a.candidate.snapshot.playerId.localeCompare(b.candidate.snapshot.playerId),
    );
  const keep = window.phase === 'renewing' ? ranked : ranked.slice(0, marketPolicy.shortlistLimit);
  const keptIds = new Set(keep.map(({ candidate }) => candidate.snapshot.playerId));
  for (const entry of ranked) {
    if (!keptIds.has(entry.candidate.snapshot.playerId))
      trace(
        observer,
        club,
        entry.candidate.snapshot.playerId,
        'not-shortlisted',
        'shortlist-limit',
        {
          rank: entry.rank,
          valuation: entry.candidate.valuation,
        },
      );
    else if (cursor >= ids.length)
      trace(observer, club, entry.candidate.snapshot.playerId, 'shortlisted', undefined, {
        rank: entry.rank,
        valuation: entry.candidate.valuation,
      });
  }
  db.prepare(
    'UPDATE offseason_tick_clubs SET cursor=?,evaluated=? WHERE tick_id=? AND team_id=?',
  ).run(cursor, JSON.stringify(keep.map(({ candidate }) => candidate)), club.tick_id, club.team_id);
  if (cursor < ids.length) return;
  if (validClub(db, club, window))
    reserveCandidates(
      db,
      club,
      window,
      keep.map(({ candidate }) => candidate),
      observer,
    );
  db.prepare(
    "UPDATE offseason_tick_clubs SET collected=1,evaluated='[]',budget_revision=(SELECT revision FROM club_budgets WHERE team_id=?) WHERE tick_id=? AND team_id=?",
  ).run(club.team_id, club.tick_id, club.team_id);
}

export function validClub(db: DatabaseSync, club: TickClub, window: TickWindow) {
  const current = db
    .prepare(
      `SELECT w.revision,w.paused,w.force_round,coalesce(d.revision,0) AS draft_revision,t.revision AS team_revision,
    b.revision AS budget_revision,l.archived,c.id AS city_id FROM offseason_windows w JOIN leagues l ON l.id=w.league_id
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
    (!city || current.city_id === city.id),
  );
}

function evaluateCandidate(
  db: DatabaseSync,
  club: TickClub,
  data: ClubData,
  window: TickWindow,
  id: string,
  observer?: MarketDecisionObserver,
): Candidate | null {
  const claimedBy = organizationClaim(db, club, data, id);
  if (claimedBy) {
    trace(observer, club, id, 'rejected', 'claimed-by-organization', {
      claimedBy,
    });
    return null;
  }
  const row = db
    .prepare('SELECT * FROM offseason_tick_players WHERE tick_id=? AND player_id=?')
    .get(club.tick_id, id) as unknown as TickPlayer;
  const base = JSON.parse(row.base),
    readiness = row.readiness ? JSON.parse(row.readiness) : null;
  const evidence = candidateEvidence(db, club, row, id);
  const policy = effectiveFrontOffice(data);
  const assignment =
    window.phase === 'renewing' && row.source_team_id
      ? data.assignmentContexts?.[row.source_team_id]
      : undefined;
  const city = assignment ? assignment.city : data.city;
  const snapshot: Candidate['snapshot'] = {
    version: 1,
    operationKey: `tick/${club.tick_id}`,
    playerId: id,
    teamId: club.team_id,
    role: row.role,
    playerRevision: row.player_revision,
    teamRevision: club.team_revision,
    base,
    ...marketTimeProjection(row, base, readiness?.readiness ?? 0),
    readiness,
    affinity: {
      player: { hometown: base.hometown, birthplace: base.birthplace, interests: base.interests },
      city,
      value: city ? cityAffinity(base, city) : { hometown: false, scene: 0 },
    },
    evidence,
    awardEffect: frozenAwardEffect(row.award_effect),
  };
  const lowerClassExperience = policy.requiresLowerClassExperience
    ? hasLowerClassExperience(snapshot, data)
    : false;
  const secondChanceEligible =
    !policy.requiresLowerClassExperience || isSecondChanceEligible(base, lowerClassExperience);
  if (policy.requiresLowerClassExperience && !secondChanceEligible) {
    trace(observer, club, id, 'rejected', 'second-chances-eligibility', {
      required: true,
      hasLowerClassExperience: lowerClassExperience,
    });
    return null;
  }
  const needs = roleNeeds(data, row, window.phase, club.team_id);
  if (!needs.length) {
    trace(observer, club, id, 'rejected', 'no-roster-need');
    return null;
  }
  const farmPerformance = data.privateFarmPerformance?.[id];
  const valuations = needs
    .map((need) => ({
      need,
      valuation: evaluatePlayer(snapshot, need, marketPolicy, farmPerformance),
    }))
    .filter((v) => v.valuation.legal);
  valuations.sort((a, b) => b.valuation.value - a.valuation.value);
  const best = valuations[0];
  if (!best) {
    trace(observer, club, id, 'rejected', 'no-legal-role', { needs });
    return null;
  }
  const cohesion = candidateCohesion(snapshot, data);
  const renewalValuation = {
    ...best.valuation,
    fit: cohesionRenewalFit(best.valuation.fit, { cohesion }, data),
  };
  if (window.phase === 'renewing' && !shouldRenew(renewalValuation, policy.market)) {
    trace(observer, club, id, 'rejected', 'renewal-threshold', {
      need: best.need,
      valuation: best.valuation,
    });
    return null;
  }
  const preferences = { ...playerPreferences(db, id), loyalty: quirkStrength(base, 'loyal') };
  const candidate = {
    snapshot,
    ...best,
    cohesion,
    preferences,
    lastTeamId: row.last_team_id,
    reservationSalary: reservationSalary(snapshot),
  };
  trace(observer, club, id, 'eligible', undefined, {
    phase: window.phase,
    need: best.need,
    valuation: best.valuation,
    preferences,
    effectiveFrontOffice: policy,
    cohesion,
    farmPerformance: farmPerformance ?? null,
    snapshot,
  });
  return candidate;
}

function marketTimeProjection(
  row: TickPlayer,
  base: Candidate['snapshot']['base'],
  readiness: number,
) {
  if (row.time_overrides == null) return { projected: projectGameSkills(base, readiness) };
  const overrides = JSON.parse(row.time_overrides);
  return {
    projected: projectTimeSkills(base, readiness, overrides),
    timeOverrides: overrides,
    timeBurden: row.time_burden ?? 0,
  };
}

function organizationClaim(db: DatabaseSync, club: TickClub, data: ClubData, playerId: string) {
  const claim = db
    .prepare(
      'SELECT team_id AS teamId FROM offseason_tick_org_claims WHERE tick_id=? AND root_team_id=? AND player_id=?',
    )
    .get(club.tick_id, data.organizationRootId ?? club.team_id, playerId);
  return claim && claim.teamId !== club.team_id ? String(claim.teamId) : undefined;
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

function roleNeeds(
  data: ClubData,
  player: TickPlayer,
  phase: string,
  employerTeamId: string,
): RoleNeed[] {
  const market = effectiveFrontOffice(data).market;
  const context = {
    enforcer: data.enforcer,
    classification:
      phase === 'renewing' && player.source_team_id
        ? (data.assignmentContexts?.[player.source_team_id]?.classification ?? data.classification)
        : data.classification,
    clubPolicy: market,
    style: data.style,
  };
  if (phase === 'renewing') {
    const current = data.roster.find((p) => p.id === player.player_id);
    const slot =
      current?.slot ??
      (player.employer_team_id === employerTeamId && player.source_team_id
        ? player.source_slot
        : null);
    if (slot !== null && slot !== undefined)
      return [
        {
          ...context,
          role: marketRole(current?.role ?? player.role, slot),
          need: market.continuity,
        },
      ];
  }
  return acquisitionNeeds(data, player, context);
}

function marketRole(role: 'batter' | 'pitcher', slot: number): RoleNeed['role'] {
  return role === 'batter' ? (slot <= 9 ? 'lineup' : 'bench') : slot <= 5 ? 'rotation' : 'bullpen';
}

export function acquisitionNeeds(
  data: ClubData,
  player: Pick<TickPlayer, 'role'>,
  context: Pick<RoleNeed, 'classification' | 'clubPolicy' | 'style'>,
): RoleNeed[] {
  const batters = data.roster.filter((p) => p.role === 'batter'),
    pitchers = data.roster.filter((p) => p.role === 'pitcher');
  const missing = missingMarketPosition(data.roster);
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

function missingMarketPosition(roster: ClubData['roster']): Position | undefined {
  const positions: Position[] = ['C', 'SS', 'CF', '2B', '3B', '1B', 'LF', 'RF'];
  return positions.find(
    (position) =>
      !roster.some((player) => {
        const profile =
          player.role === 'batter'
            ? player.profile
            : player.profile.twoWay?.role === 'batter'
              ? { ...player.profile, ...player.profile.twoWay }
              : null;
        return profile && canCover(withTrainedPositions(profile as LineupPlayer), position);
      }),
  );
}

export function playerPreferences(db: DatabaseSync, id: string): Candidate['preferences'] {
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
  observer?: MarketDecisionObserver,
) {
  const data = JSON.parse(club.data) as ClubData;
  const policy = effectiveFrontOffice(data);
  for (const candidate of candidates) {
    const person = db
      .prepare('SELECT revision,retired FROM players WHERE id=?')
      .get(candidate.snapshot.playerId);
    if (!person || person.retired || person.revision !== candidate.snapshot.playerRevision) {
      trace(observer, club, candidate.snapshot.playerId, 'skipped', 'stale-player');
      continue;
    }
    const slot =
      window.phase === 'renewing'
        ? renewalAssignmentSlot(db, club.tick_id, candidate.snapshot.playerId)
        : firstOpenRosterSlot(
            db,
            club.team_id,
            candidate.snapshot.role,
            initialFinancialPolicy.rosterTargets[candidate.snapshot.role],
          );
    if (slot === undefined) {
      trace(observer, club, candidate.snapshot.playerId, 'skipped', 'no-open-roster-slot');
      continue;
    }
    const ordinal = signingOrdinal(db, club.team_id),
      id = `market/${window.season_id}/${window.phase}/${window.round}/${club.tick_id}/${club.team_id}/${candidate.snapshot.playerId}`;
    const terms = affordableCandidateTerms(db, club.team_id, ordinal, candidate, policy);
    if (!terms) {
      trace(
        observer,
        club,
        candidate.snapshot.playerId,
        'declined',
        'below-minimum-salary',
        {
          salaryAnchor: candidate.valuation.salaryAnchor,
          seasons: candidate.valuation.seasons,
        },
        'reservation',
      );
      continue;
    }
    const { salary, seasons } = terms;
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
      classification: candidate.need.classification,
      opportunity: candidate.valuation.opportunity,
      fit: candidate.valuation.fit,
      affinity: snapshot.affinity.value,
      continuity: window.phase === 'renewing' || candidate.lastTeamId === club.team_id,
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
    trace(
      observer,
      club,
      candidate.snapshot.playerId,
      'reserved',
      undefined,
      {
        proposal,
        valuation: candidate.valuation,
        effectiveFrontOffice: policy,
      },
      'reservation',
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

function renewalAssignmentSlot(db: DatabaseSync, tickId: number, playerId: string) {
  const slot = db
    .prepare(
      'SELECT source_slot AS slot FROM offseason_tick_players WHERE tick_id=? AND player_id=?',
    )
    .get(tickId, playerId)?.slot;
  return slot === null || slot === undefined ? undefined : Number(slot);
}

function trace(
  observer: MarketDecisionObserver | undefined,
  club: TickClub,
  playerId: string,
  outcome: string,
  reason?: string,
  details?: unknown,
  stage: 'evaluation' | 'reservation' | 'settlement' = 'evaluation',
) {
  observer?.({
    tickId: club.tick_id,
    teamId: club.team_id,
    playerId,
    stage,
    outcome,
    ...(reason && { reason }),
    ...(details !== undefined && { details }),
  });
}

export function rankValue(candidate: Candidate, data: ClubData) {
  const { valuation, snapshot } = candidate;
  const policy = effectiveFrontOffice(data);
  const contribution =
    (valuation.ability + valuation.historyAdjustment + valuation.styleAdjustment) *
      policy.candidatePerformanceWeight +
    valuation.upsideAdjustment * policy.upsideWeight;
  const efficiency = Math.min(1, valuation.value / Math.max(1, valuation.salaryAnchor));
  return (
    contribution * (1 - policy.valueEfficiencyWeight + policy.valueEfficiencyWeight * efficiency) +
    valuation.ability * cohesionRankingShare(candidate, data) +
    (snapshot.awardEffect?.desirability ?? 0) * marketPolicy.abilityUnits +
    policy.organizationPreference *
      Number(hasLowerClassExperience(snapshot, data) || snapshot.affinity.value.hometown)
  );
}

function hasLowerClassExperience(snapshot: Candidate['snapshot'], data: ClubData) {
  return Boolean(
    data.lowerClassExperience?.[snapshot.playerId] ||
    data.privateFarmExperience?.[snapshot.playerId] ||
    (snapshot.evidence &&
      classRank(snapshot.evidence.classification) > classRank(data.classification)),
  );
}

export function effectiveFrontOffice(data: ClubData) {
  return (
    data.effectiveFrontOffice ??
    composeFrontOfficePolicy(data.policy, data.frontOffice?.quirks ?? [])
  );
}

function classRank(classification: ClubData['classification']) {
  return { sun: 0, earth: 1, moon: 2 }[classification];
}

/** Try shorter guarantees before abandoning a candidate; player acceptance still decides the offer. */
export function affordableCandidateTerms(
  db: DatabaseSync,
  teamId: string,
  ordinal: number,
  candidate: Candidate,
  policy: ReturnType<typeof effectiveFrontOffice>,
) {
  for (let seasons = candidate.valuation.seasons; seasons >= 1; seasons--) {
    const cap =
      policy.annualSalaryCapRate === null
        ? Infinity
        : Math.floor(
            Math.min(
              ...contractBuckets(ordinal, seasons, marketPolicy.minimumSalary).map(
                ({ clubSeasonOrdinal }) => budgetForClubSeason(db, teamId, clubSeasonOrdinal),
              ),
            ) * policy.annualSalaryCapRate,
          );
    const salary = Math.min(
      Math.floor(candidate.valuation.salaryAnchor * policy.valueCeilingMultiplier),
      affordableSalary(db, teamId, ordinal, seasons, candidate.snapshot.playerId),
      cap,
    );
    if (salary >= marketPolicy.minimumSalary) return { salary, seasons };
  }
  return undefined;
}
