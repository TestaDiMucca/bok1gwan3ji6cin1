import type { DatabaseSync } from 'node:sqlite';
import type { Position } from '#models/exhibition';
import { capturePlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { evaluatePlayer, reservationSalary } from '#server/baseball/offseason/evaluation/valuation';
import { choosePlayerOffer } from '#server/baseball/offseason/evaluation/preferences';
import { playerPreferences } from '#server/baseball/offseason/market/proposals';
import {
  isSecondChanceEligible,
  readLowerClassExperience,
} from '#server/baseball/offseason/front-office/experience';
import { readFrontOfficePolicy } from './repository.ts';
import type { LeagueClass } from '#models/league/classification';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { affordableSalary } from '#server/baseball/offseason/finance/ledger';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { assignmentGameContext } from '#server/baseball/farms/assignments/game-context';
import { unsignedPlayerWorkload } from '#server/baseball/league/workload/history/player-history';
import { canStartWithHistory } from '#server/baseball/league/workload/rotation-workload';

const candidateBatchSize = 128;

/** Evaluate unsigned players with the same ratings and offer preferences as the market. */
export function unsignedRepairCandidates(
  db: DatabaseSync,
  teamId: string,
  employerId: string,
  role: 'batter' | 'pitcher',
  slot: number,
  position: Position | undefined,
  seed: number,
  key: string,
  after: string,
  now: number,
) {
  const club = db
    .prepare(
      `SELECT l.classification,t.style FROM teams t JOIN divisions d ON d.id=t.division_id
     JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
    )
    .get(employerId)!;
  const classification = club.classification as LeagueClass;
  const policy = readFrontOfficePolicy(db, employerId).effective;
  const people = db
    .prepare(
      `SELECT p.id FROM players p WHERE p.role=? AND p.retired=0 AND p.public_known=1
     AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=p.id AND m.ended_at IS NULL)
     AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=p.id AND c.status='active')
     AND NOT EXISTS(SELECT 1 FROM offseason_offers o WHERE o.player_id=p.id AND o.status='live')
     AND NOT EXISTS(SELECT 1 FROM discipline_cases d WHERE d.actor_kind='player' AND d.actor_id=p.id AND d.served<d.games)
     AND NOT EXISTS(SELECT 1 FROM player_injuries i WHERE i.player_id=p.id
       AND i.after_completed+i.games_out > (SELECT count(*) FROM scheduled_games g
         JOIN league_game_results r ON r.game_id=g.id WHERE g.home_team_id=i.club_id OR g.away_team_id=i.club_id))
       AND p.id>? ORDER BY p.id LIMIT ?`,
    )
    .all(role, after, candidateBatchSize + 1);
  const more = people.length > candidateBatchSize;
  const batch = people.slice(0, candidateBatchSize);
  const cursor = batch.at(-1)?.id;
  const workload = role === 'pitcher' ? assignmentGameContext(db, teamId, now).workload : undefined;
  const candidates: Array<{ id: string; value: number; salary: number }> = [];
  const ordinal = signingOrdinal(db, employerId);
  {
    const ids = batch.map(({ id }) => String(id));
    const experience = policy.requiresLowerClassExperience
      ? readLowerClassExperience(db, ids, classification)
      : {};
    for (const id of ids) {
      if (workload && !canStartWithHistory(unsignedPlayerWorkload(db, id), workload)) continue;
      const snapshot = capturePlayerSnapshot(db, key, id, teamId);
      if (
        policy.requiresLowerClassExperience &&
        !isSecondChanceEligible(snapshot.base, experience[id] ?? false)
      )
        continue;
      const need = {
        role:
          role === 'batter'
            ? slot <= 9
              ? ('lineup' as const)
              : ('bench' as const)
            : slot <= 5
              ? ('rotation' as const)
              : ('bullpen' as const),
        position,
        classification,
        clubPolicy: policy.market,
      };
      const valuation = evaluatePlayer(snapshot, need);
      if (!valuation.legal) continue;
      const salary = Math.min(
        valuation.salaryAnchor,
        affordableSalary(db, employerId, ordinal, 1, id),
        policy.annualSalaryCapRate === null
          ? Infinity
          : Math.floor(
              Number(
                db.prepare('SELECT annual_budget FROM club_budgets WHERE team_id=?').get(employerId)
                  ?.annual_budget,
              ) * policy.annualSalaryCapRate,
            ),
      );
      if (salary < initialFinancialPolicy.minimumSalary) continue;
      const offer = {
        id: key,
        teamId: employerId,
        salary,
        seasons: 1,
        classification,
        opportunity: valuation.opportunity,
        fit: valuation.fit,
        affinity: snapshot.affinity.value,
        continuity: false,
        reservationSalary: reservationSalary(snapshot),
      };
      if (choosePlayerOffer([offer], playerPreferences(db, id), seed))
        candidates.push({ id, value: valuation.value, salary });
    }
  }
  return {
    candidates: candidates.sort((a, b) => b.value - a.value || a.id.localeCompare(b.id)),
    cursor: cursor == null ? after : String(cursor),
    more,
  };
}
