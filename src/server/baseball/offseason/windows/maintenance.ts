import type { DatabaseSync } from 'node:sqlite';
import { marketPolicy } from '#data/offseason/market-policy';
import { resetTradeRounds } from '#server/baseball/offseason/trades/waivers';

/** A reset invalidates in-flight world snapshots; committed contracts keep their history. */
export function resetOffseason(db: DatabaseSync, seasons: readonly string[], now: number) {
  resetTradeRounds(db, seasons, now);
  db.exec(`UPDATE club_budgets SET revision=revision+1 WHERE team_id IN (
      SELECT o.team_id FROM offseason_offers o JOIN offseason_proposals p ON p.id=o.id WHERE o.status='live');
    UPDATE offseason_offers SET status='withdrawn',revision=revision+1 WHERE status='live' AND id IN (SELECT id FROM offseason_proposals);
    DELETE FROM offseason_ticks;`);
  for (const id of seasons) db.prepare('DELETE FROM offseason_windows WHERE season_id=?').run(id);
  db.prepare('UPDATE offseason_clock SET active_tick=NULL,next_due=? WHERE id=1').run(
    now + marketPolicy.roundDelayMs,
  );
}

export function markOffseasonPublished(db: DatabaseSync, leagueId: string, newSeasonId: string) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='offseason_windows'").get()) return;
  db.prepare(
    `UPDATE offseason_windows SET phase='published',revision=revision+1,next_due=NULL,blocked_reason=NULL
    WHERE league_id=? AND season_id<>? AND phase IN ('repair','ready')`,
  ).run(leagueId, newSeasonId);
}
