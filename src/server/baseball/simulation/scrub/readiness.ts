import type { DatabaseSync } from 'node:sqlite';
import type { GameResult } from '#models/game-result';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { actualExposures } from '#server/baseball/players/readiness/exposure';
import { advanceReadiness } from '#server/baseball/players/readiness/policy';
import { readReadiness } from '#server/baseball/players/readiness/repository';

/** Consume one final current source inside the same writer transaction as its final snapshot. */
export function applyScrubReadiness(
  db: DatabaseSync,
  gameId: string,
  frozen: FrozenGame,
  result: GameResult,
): boolean {
  if (!db.isTransaction)
    throw new Error('Scrub readiness must commit with its final source in a writer transaction.');
  const claimed = db
    .prepare(
      `UPDATE scrub_current_game SET readiness_applied=1
       WHERE singleton=1 AND id=? AND status='final' AND readiness_applied=0`,
    )
    .run(gameId);
  if (!claimed.changes) return false;
  // Older frozen inputs retain their previous behavior and do not train retroactively.
  if (frozen.readiness?.policyVersion !== 1) return true;
  const save = db.prepare(
    'UPDATE player_readiness SET readiness=?,peak=?,revision=revision+1 WHERE player_id=?',
  );
  for (const [id, exposure] of actualExposures(result, frozen.fixture)) {
    const context = frozen.readiness.players[id];
    if (!context || exposure <= 0) continue;
    if (context.competition !== 'scrub')
      throw new Error('A scrub final requires its frozen scrub readiness context.');
    const current = readReadiness(db, id);
    if (!current) continue;
    const next = advanceReadiness(current, exposure, 'scrub', context.traits);
    save.run(next.readiness, next.peak, id);
  }
  return true;
}
