import { rebasePlayerInjuries } from './injury-membership.ts';
import { rebasePlayerWorkload } from '#server/league/workload/history/player-history';
import { changeMembershipContract, type ContractTerms } from '#server/offseason/finance/ledger';
import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '#server/storage/database';
import { conflict, missing } from '#server/management/errors';

/** Membership changes keep the person, profile and injury clock intact. Slot legality remains a caller responsibility. */
export function associatePlayer(
  db: DatabaseSync,
  playerId: string,
  teamId: string | null,
  slot?: number,
  now = Date.now(),
  terms?: ContractTerms,
) {
  const change = () => {
    const player = db.prepare('SELECT role,retired FROM players WHERE id=?').get(playerId);
    if (!player) missing('Player not found.');
    if (player.retired && teamId) conflict('This player has retired.');
    if (teamId && (!Number.isSafeInteger(slot) || slot! < 1))
      conflict('Choose a valid roster slot.');
    const previous = db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(playerId);
    const previousTeam = previous?.team_id ?? null;
    if (previousTeam === teamId) return;
    if (
      db
        .prepare(
          "SELECT 1 FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id WHERE r.status='live' AND (g.home_team_id IN (?,?) OR g.away_team_id IN (?,?)) LIMIT 1",
        )
        .get(previousTeam, teamId, previousTeam, teamId)
    )
      conflict('Finish the current games before changing club membership.');
    changeMembershipContract(db, playerId, teamId, now, terms);
    rebasePlayerWorkload(db, playerId, teamId);
    rebasePlayerInjuries(db, playerId, teamId);
    db.prepare(
      'UPDATE player_memberships SET ended_at=? WHERE player_id=? AND ended_at IS NULL',
    ).run(now, playerId);
    if (teamId)
      db.prepare(
        'INSERT INTO player_memberships(player_id,team_id,role,slot,started_at) VALUES(?,?,?,?,?)',
      ).run(playerId, teamId, player.role, slot!, now);
    db.prepare('UPDATE players SET revision=revision+1 WHERE id=?').run(playerId);
    db.prepare('UPDATE teams SET revision=revision+1 WHERE id IN (?,?)').run(previousTeam, teamId);
  };
  return db.isTransaction ? change() : inTransaction(db, change);
}
