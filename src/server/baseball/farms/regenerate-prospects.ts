import type { DatabaseSync } from 'node:sqlite';
import { writeRerolledPlayer } from '#server/application/management/players/generation/player-draft';
import { conflict, missing } from '#server/application/management/errors';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { initializePlayerCivicFavorites } from '#server/world/civic/player-favorites';
import type { LeagueClass } from '#models/league/classification';
import type { ManagedPlayer } from '#models/management';
import { inTransaction } from '#server/infrastructure/storage/database';

export function farmsWithHiddenProspects(db: DatabaseSync) {
  return db
    .prepare(
      `SELECT f.parent_team_id AS parentId,f.farm_team_id AS farmId FROM club_farm_links f
     WHERE f.active=1 AND EXISTS(SELECT 1 FROM player_memberships m JOIN players p ON p.id=m.player_id
     WHERE m.team_id=f.farm_team_id AND m.ended_at IS NULL AND p.public_known=0 AND p.retired=0)
     ORDER BY f.parent_team_id`,
    )
    .all()
    .map((row) => ({ parentId: String(row.parentId), farmId: String(row.farmId) }));
}

export function regenerateFarmProspects(db: DatabaseSync, parentId: string, farmId: string) {
  return inTransaction(db, () => {
    const farm = db
      .prepare(
        `SELECT l.classification FROM club_farm_links f JOIN teams t ON t.id=f.farm_team_id
       JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       WHERE f.parent_team_id=? AND f.farm_team_id=? AND f.active=1`,
      )
      .get(parentId, farmId);
    if (!farm) missing('The active farm assignment was not found.');
    const players = db
      .prepare(
        `SELECT p.id,p.role,p.player,p.revision,m.slot FROM player_memberships m
       JOIN players p ON p.id=m.player_id WHERE m.team_id=? AND m.ended_at IS NULL
       AND p.public_known=0 AND p.retired=0 ORDER BY p.id`,
      )
      .all(farmId);
    if (!players.length) conflict('This farm has no hidden prospects to regenerate.');
    for (const row of players) {
      const player: ManagedPlayer = {
        id: String(row.id),
        role: row.role as ManagedPlayer['role'],
        slot: Number(row.slot),
        revision: Number(row.revision),
        retired: false,
        profile: JSON.parse(String(row.player)),
      };
      writeRerolledPlayer(db, player);
      db.prepare('DELETE FROM player_readiness WHERE player_id=?').run(player.id);
      initializeReadiness(
        db,
        player.id,
        farm.classification as LeagueClass,
        false,
        `${player.id}/regenerate/${player.revision + 1}`,
      );
    }
    initializePlayerCivicFavorites(
      db,
      players.map((row) => String(row.id)),
    );
    return { updated: players.length };
  });
}
