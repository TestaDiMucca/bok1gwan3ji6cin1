import type { DatabaseSync } from 'node:sqlite';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';
import { unavailableClubPlayers } from '#server/baseball/discipline/unavailable';
import { repairInSeasonRoster, needsInSeasonRepair } from './repair.ts';

/** Queue availability needs after game results and farm decisions are recorded. */
export function queueInSeasonRepairs(db: DatabaseSync, gameId: string, now = Date.now()) {
  const game = db
    .prepare('SELECT home_team_id,away_team_id FROM scheduled_games WHERE id=?')
    .get(gameId);
  if (!game) return;
  for (const id of [String(game.home_team_id), String(game.away_team_id)]) {
    const parent = db
      .prepare('SELECT parent_team_id FROM club_farm_links WHERE farm_team_id=? AND active=1')
      .get(id);
    const employer = parent ? String(parent.parent_team_id) : id;
    if (!unavailableClubPlayers(db, id).length || !needsInSeasonRepair(db, id, now)) continue;
    db.prepare(
      'INSERT OR IGNORE INTO in_season_roster_repairs(team_id,employer_id,game_id) VALUES(?,?,?)',
    ).run(id, employer, gameId);
  }
}

export function nextInSeasonRepair(db: DatabaseSync) {
  if (db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()?.active_tick != null)
    return undefined;
  return db
    .prepare('SELECT team_id,employer_id,game_id FROM in_season_roster_repairs ORDER BY team_id')
    .all()
    .find((row) => !hasFrozenRoster(db, [String(row.team_id), String(row.employer_id)]));
}

export function processInSeasonRepair(db: DatabaseSync, now: number, teamId?: string) {
  if (db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()?.active_tick != null)
    return false;
  const row = teamId
    ? db
        .prepare('SELECT team_id,employer_id FROM in_season_roster_repairs WHERE team_id=?')
        .get(teamId)
    : nextInSeasonRepair(db);
  if (!row) return false;
  const team = String(row.team_id);
  if (hasFrozenRoster(db, [team, String(row.employer_id)])) return false;
  const result = repairInSeasonRoster(db, team, String(row.employer_id), now);
  if (result !== 'pending' && result !== 'signed')
    db.prepare('DELETE FROM in_season_roster_repairs WHERE team_id=?').run(team);
  return true;
}
