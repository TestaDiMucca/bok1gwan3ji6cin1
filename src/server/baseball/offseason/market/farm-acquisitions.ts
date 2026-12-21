import type { DatabaseSync } from 'node:sqlite';
import { farmMarketPolicy, farmRosterPolicy } from '#data/farm-policy';
import { marketPolicy } from '#data/offseason/market-policy';
import type { LeagueClass } from '#models/league/classification';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';
import { farmSlot, readFarmRoster } from './farm-slots.ts';
import { firstOpenRosterSlot } from '#server/baseball/players/roster-slots';
import { detachPrivatePlayer } from '#server/baseball/players/memberships';
import { releaseContract } from '#server/baseball/offseason/finance/ledger';
import { capturePlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { evaluatePlayer, reservationSalary } from '#server/baseball/offseason/evaluation/valuation';
import { choosePlayerOffer } from '#server/baseball/offseason/evaluation/preferences';
import { affordableSalary } from '#server/baseball/offseason/finance/ledger';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { assignContractPlayer } from '#server/baseball/offseason/finance/operations';
import { ManagementError } from '#errors/custom-errors';
import { sampleMarketCandidates } from './capture.ts';
import {
  acquisitionNeeds,
  affordableCandidateTerms,
  effectiveFrontOffice,
  playerPreferences,
} from './proposals.ts';
import type { Candidate, ClubData } from './models.ts';
import { recordMarketActivity } from '#server/baseball/offseason/pool/report';

/** Review one automatic farm per writer turn after the final market round. */
export function reviewNextFarm(
  db: DatabaseSync,
  tick: number,
  seasonId: string,
  now: number,
): boolean {
  const farm = db
    .prepare(
      `SELECT f.farm_team_id AS farmId,f.parent_team_id AS parentId,l.classification,
    c.data FROM club_farm_links f JOIN teams t ON t.id=f.farm_team_id
    JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
    JOIN offseason_tick_clubs c ON c.team_id=f.parent_team_id AND c.tick_id=? AND c.season_id=?
    JOIN club_budgets b ON b.team_id=f.parent_team_id AND b.closed_reason IS NULL
    LEFT JOIN farm_market_reviews r ON r.season_id=c.season_id AND r.farm_team_id=f.farm_team_id
    WHERE f.kind='automatic' AND f.active=1 AND r.season_id IS NULL ORDER BY f.farm_team_id LIMIT 1`,
    )
    .get(tick, seasonId);
  if (!farm) return false;
  const farmId = String(farm.farmId),
    parentId = String(farm.parentId);
  const key = `farm-market/${seasonId}/${farmId}`;
  const data = JSON.parse(String(farm.data)) as ClubData;
  const roster = readFarmRoster(db, farmId);
  let acquired: string | null = null,
    replaced: string | null = null;
  if (farmMarketPolicy.acquisitionsPerMarket > 0 && !hasFrozenRoster(db, [parentId, farmId])) {
    const roles = (['batter', 'pitcher'] as const).filter(
      (role) =>
        firstOpenRosterSlot(db, farmId, role, farmRosterPolicy.targets[role]) !== undefined ||
        roster.some(
          (p) => p.role === role && !p.public_known && (!p.employer || p.employer === parentId),
        ),
    );
    const candidates = roles.length
      ? sampleMarketCandidates(db, tick, farmId, roles).slice(0, marketPolicy.shortlistLimit)
      : [];
    for (const playerId of candidates) {
      const role = availableRole(db, playerId);
      if (!role) continue;
      const place = farmSlot(db, farmId, parentId, role, roster);
      if (!place) continue;
      const { slot, placeholder } = place;
      const reduced = {
        ...data,
        classification: farm.classification as LeagueClass,
        roster: roster
          .filter((p) => p.id !== placeholder?.id)
          .map((p) => ({
            id: String(p.id),
            role: p.role as 'batter' | 'pitcher',
            slot: Number(p.slot),
            profile: JSON.parse(String(p.player)),
          })),
      };
      const need = acquisitionNeeds(
        reduced,
        { role },
        {
          classification: reduced.classification,
          clubPolicy: effectiveFrontOffice(data).market,
          style: data.style,
        },
      )[0];
      if (!need) continue;
      const snapshot = capturePlayerSnapshot(db, key, playerId, farmId);
      const valuation = evaluatePlayer(snapshot, need);
      if (!valuation.legal) continue;
      if (placeholder) {
        const prior = capturePlayerSnapshot(db, key, String(placeholder.id), farmId);
        if (valuation.value <= evaluatePlayer(prior, need).value) continue;
      }
      const preferences = playerPreferences(db, playerId);
      const candidate: Candidate = {
        snapshot,
        valuation,
        need,
        preferences,
        lastTeamId: null,
        reservationSalary: reservationSalary(snapshot),
      };
      const ordinal = signingOrdinal(db, parentId);
      const terms = affordableCandidateTerms(
        db,
        parentId,
        ordinal,
        candidate,
        effectiveFrontOffice(data),
      );
      if (!terms) continue;
      // Farm assignments do not fill a parent roster vacancy.
      const salary = Math.min(
        terms.salary,
        affordableSalary(db, parentId, ordinal, terms.seasons, ''),
      );
      if (salary < marketPolicy.minimumSalary) continue;
      const offer = {
        id: key,
        teamId: parentId,
        salary,
        seasons: terms.seasons,
        classification: need.classification,
        opportunity: valuation.opportunity,
        fit: valuation.fit,
        affinity: snapshot.affinity.value,
        continuity: false,
        reservationSalary: candidate.reservationSalary,
      };
      if (!choosePlayerOffer([offer], preferences, tick)) continue;
      db.exec('SAVEPOINT farm_market_signing');
      try {
        if (placeholder) {
          const id = String(placeholder.id);
          if (placeholder.employer)
            releaseContract(db, id, `${key}/release/${id}`, now, 'farm-market', false);
          detachPrivatePlayer(db, id, now);
          recordMarketActivity(db, seasonId, key, 'farm-cleanup');
        }
        const teamRevision = Number(
          db.prepare('SELECT revision FROM teams WHERE id=?').get(parentId)!.revision,
        );
        const farmRevision = Number(
          db.prepare('SELECT revision FROM teams WHERE id=?').get(farmId)!.revision,
        );
        assignContractPlayer(
          db,
          {
            playerId,
            teamId: parentId,
            teamRevision,
            playerRevision: snapshot.playerRevision,
            assignmentTeamId: farmId,
            assignmentTeamRevision: farmRevision,
            slot,
            salary,
            seasons: terms.seasons,
            operationKey: key,
            source: 'farm-market',
          },
          now,
        );
        db.exec('RELEASE farm_market_signing');
        acquired = playerId;
        replaced = placeholder ? String(placeholder.id) : null;
        break;
      } catch (error) {
        db.exec('ROLLBACK TO farm_market_signing; RELEASE farm_market_signing');
        if (!(error instanceof ManagementError)) throw error;
      }
    }
  }
  db.prepare(
    `INSERT INTO farm_market_reviews(season_id,farm_team_id,operation_key,player_id,replaced_player_id,reviewed_at)
    VALUES(?,?,?,?,?,?)`,
  ).run(seasonId, farmId, key, acquired, replaced, now);
  return true;
}

function availableRole(db: DatabaseSync, playerId: string): 'batter' | 'pitcher' | undefined {
  const row = db
    .prepare(
      `SELECT p.role FROM players p WHERE p.id=? AND p.retired=0 AND p.public_known=1
    AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=p.id AND m.ended_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=p.id AND c.status='active')
    AND NOT EXISTS(SELECT 1 FROM offseason_offers o WHERE o.player_id=p.id AND o.status='live')`,
    )
    .get(playerId);
  return row?.role === 'batter' || row?.role === 'pitcher' ? row.role : undefined;
}
