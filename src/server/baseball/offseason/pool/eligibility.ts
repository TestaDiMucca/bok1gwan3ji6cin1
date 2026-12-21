import type { DatabaseSync } from 'node:sqlite';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { affordableSalary } from '#server/baseball/offseason/finance/ledger';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import {
  isSecondChanceEligible,
  readLowerClassExperience,
} from '#server/baseball/offseason/front-office/experience';
import type { ClubData, TickWindow } from '#server/baseball/offseason/market/models';
import { farmSlot, readFarmRoster } from '#server/baseball/offseason/market/farm-slots';
import { firstOpenRosterSlot } from '#server/baseball/players/roster-slots';
import { effectiveFrontOffice } from '#server/baseball/offseason/market/proposals';

type Role = 'batter' | 'pitcher';

/** Remember who could receive an offer during this market, including earlier rounds. */
export function recordPoolEligibility(db: DatabaseSync, tick: number, window: TickWindow) {
  if (window.phase !== 'market') return;
  const players = db
    .prepare(
      `SELECT t.player_id,t.role,t.base FROM offseason_tick_players t
    JOIN players p ON p.id=t.player_id WHERE t.tick_id=? AND t.source_team_id IS NULL
    AND t.employer_team_id IS NULL AND p.public_known=1
    AND NOT EXISTS(SELECT 1 FROM offseason_offers o WHERE o.player_id=p.id AND o.status='live')
    AND NOT EXISTS(SELECT 1 FROM market_pool_candidates c
      WHERE c.season_id=? AND c.player_id=t.player_id) ORDER BY t.player_id`,
    )
    .all(tick, window.season_id);
  if (!players.length) return;
  const representatives = new Map<Role, string>();
  for (const player of players) representatives.set(player.role as Role, String(player.player_id));
  const clubs = db
    .prepare(
      `SELECT c.team_id,c.data FROM offseason_tick_clubs c
    WHERE c.tick_id=? AND c.season_id=? ORDER BY c.team_id`,
    )
    .all(tick, window.season_id)
    .flatMap((row) => {
      const data = JSON.parse(String(row.data)) as ClubData;
      const roles = eligibleRoles(db, String(row.team_id), representatives);
      return roles.length
        ? [
            {
              roles,
              classification: data.classification,
              restricted: effectiveFrontOffice(data).requiresLowerClassExperience,
            },
          ]
        : [];
    });
  if (!clubs.length) return;
  const insert = db.prepare(
    'INSERT OR IGNORE INTO market_pool_candidates(season_id,player_id) VALUES(?,?)',
  );
  for (let offset = 0; offset < players.length; offset += 256) {
    const batch = players.slice(offset, offset + 256);
    const ids = batch.map((p) => String(p.player_id));
    const experience = new Map(
      [...new Set(clubs.filter((c) => c.restricted).map((c) => c.classification))].map(
        (classification) => [classification, readLowerClassExperience(db, ids, classification)],
      ),
    );
    for (const player of batch) {
      const profile = JSON.parse(String(player.base));
      if (
        clubs.some(
          (club) =>
            club.roles.some((role) => role === player.role) &&
            (!club.restricted ||
              isSecondChanceEligible(
                profile,
                experience.get(club.classification)?.[String(player.player_id)] ?? false,
              )),
        )
      )
        insert.run(window.season_id, String(player.player_id));
    }
  }
}

function eligibleRoles(db: DatabaseSync, team: string, players: ReadonlyMap<Role, string>): Role[] {
  const farm = db
    .prepare(
      "SELECT farm_team_id FROM club_farm_links WHERE parent_team_id=? AND active=1 AND kind='automatic'",
    )
    .get(team);
  const farmId = farm ? String(farm.farm_team_id) : undefined;
  const roster = farmId ? readFarmRoster(db, farmId) : [];
  const ordinal = signingOrdinal(db, team);
  return (['batter', 'pitcher'] as const).filter((role) => {
    const player = players.get(role);
    if (!player) return false;
    const parentSlot =
      firstOpenRosterSlot(db, team, role, initialFinancialPolicy.rosterTargets[role]) !== undefined;
    const farmPlace = farmId && farmSlot(db, farmId, team, role, roster);
    return (
      (parentSlot &&
        affordableSalary(db, team, ordinal, 1, player) >= initialFinancialPolicy.minimumSalary) ||
      (Boolean(farmPlace) &&
        affordableSalary(db, team, ordinal, 1, '') >= initialFinancialPolicy.minimumSalary)
    );
  });
}
