import type { DatabaseSync } from 'node:sqlite';
import { marketPolicy } from '#data/offseason/market-policy';
import { expireContract } from '#server/baseball/offseason/finance/ledger';
import { associatePlayer, detachPrivatePlayer } from '#server/baseball/players/memberships';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';

const due = `FROM player_contracts c JOIN season_clubs sc ON sc.team_id=c.team_id
  WHERE sc.season_id=$season AND c.status='active'
  AND (SELECT count(*) FROM contract_season_credits x WHERE x.contract_id=c.id)>=c.seasons`;
const unlocked = `NOT EXISTS(SELECT 1 FROM player_memberships m JOIN scheduled_games g
  ON g.home_team_id=m.team_id OR g.away_team_id=m.team_id
  JOIN league_game_runs r ON r.game_id=g.id AND r.status='live'
  WHERE m.player_id=c.player_id AND m.ended_at IS NULL)`;

/** Finish only safe people in one bounded batch; frozen games keep their saved participants. */
export function expireIncumbents(db: DatabaseSync, seasonId: string, now: number) {
  const people = db
    .prepare(`SELECT c.player_id ${due} AND ${unlocked} ORDER BY c.player_id LIMIT $limit`)
    .all({ $season: seasonId, $limit: marketPolicy.evaluationBatchSize });
  for (const row of people) {
    const id = String(row.player_id),
      key = `expire/${seasonId}/${id}`;
    const member = db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(id);
    if (member && hasFrozenRoster(db, [String(member.team_id)])) continue;
    if (expireContract(db, id, key, now)) {
      if (!db.prepare('SELECT public_known FROM players WHERE id=?').get(id)?.public_known)
        detachPrivatePlayer(db, id, now);
      else
        associatePlayer(db, id, null, undefined, now, {
          operationKey: key,
          salary: marketPolicy.minimumSalary,
          seasons: 1,
          source: 'contract-expiry',
        });
    }
  }
  return !db.prepare(`SELECT 1 ${due} LIMIT 1`).get({ $season: seasonId });
}

export function pendingExpirySeason(db: DatabaseSync): string | undefined {
  const windows = db
    .prepare(
      `SELECT season_id FROM offseason_windows WHERE phase='renewing'
    AND round>=? AND paused=0 ORDER BY revision,season_id`,
    )
    .all(marketPolicy.renewalRounds);
  for (const row of windows) {
    const seasonId = String(row.season_id);
    if (
      !db.prepare(`SELECT 1 ${due} LIMIT 1`).get({ $season: seasonId }) ||
      db.prepare(`SELECT 1 ${due} AND ${unlocked} LIMIT 1`).get({ $season: seasonId })
    )
      return seasonId;
  }
}

export function finishPendingExpiry(db: DatabaseSync, now: number) {
  const seasonId = pendingExpirySeason(db);
  if (!seasonId) return false;
  const done = expireIncumbents(db, seasonId, now);
  const next = now + marketPolicy.roundDelayMs;
  db.prepare(
    `UPDATE offseason_windows SET phase=?,round=?,next_due=?,revision=revision+1 WHERE season_id=?`,
  ).run(
    done ? 'market' : 'renewing',
    done ? 0 : marketPolicy.renewalRounds,
    done ? next : null,
    seasonId,
  );
  if (done)
    db.prepare(
      'UPDATE offseason_clock SET next_due=CASE WHEN next_due IS NULL THEN ? ELSE min(next_due,?) END WHERE id=1',
    ).run(next, next);
  return true;
}

/** Only completed old guarantees are withheld; a renewed contract is immediately eligible. */
export function pendingExpiryPlayers(db: DatabaseSync, teamId: string) {
  return new Set(
    db
      .prepare(
        `SELECT c.player_id FROM player_contracts c
    JOIN player_memberships m ON m.player_id=c.player_id AND m.ended_at IS NULL
    JOIN season_clubs sc ON sc.team_id=c.team_id JOIN offseason_windows w ON w.season_id=sc.season_id
    WHERE m.team_id=? AND c.status='active' AND w.phase='renewing' AND w.round>=?
      AND (SELECT count(*) FROM contract_season_credits x WHERE x.contract_id=c.id)>=c.seasons`,
      )
      .all(teamId, marketPolicy.renewalRounds)
      .map(({ player_id }) => String(player_id)),
  );
}
