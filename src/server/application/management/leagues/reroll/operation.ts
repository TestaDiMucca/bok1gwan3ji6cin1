import type { DatabaseSync } from 'node:sqlite';
import type { LeagueRerollProgress } from '#models/league/reroll';
import { randomInt, randomUUID } from 'node:crypto';
import { conflict } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { resetCurrentSeasons } from '#server/application/management/world/world-maintenance';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { backfillRecords, recordsPending } from '#server/baseball/records/season';
import { rerollScope, type ReplayTarget } from './scope.ts';
import { rerollProfiles } from './profiles.ts';
import { readLeagueReroll } from './state.ts';

/** Reset in one transaction, then replay from the saved progress outside the transaction. */
export async function rerollLeague(
  db: DatabaseSync,
  filename: string,
  input: {
    leagueId: string;
    revision: number;
    now: number;
    resumeId?: string;
    unpublishedOnly?: boolean;
  },
  onProgress?: (progress: LeagueRerollProgress) => void,
) {
  let id: string;
  let targets: ReplayTarget[];
  if (input.resumeId) {
    const pending = readLeagueReroll(db, input.leagueId);
    if (!pending || pending.id !== input.resumeId) conflict('This re-roll is no longer pending.');
    id = pending.id;
    const row = db.prepare('SELECT targets FROM league_rerolls WHERE id=?').get(id)!;
    targets = JSON.parse(String(row.targets)) as ReplayTarget[];
    for (const target of targets) {
      if (
        !db
          .prepare(
            `SELECT 1 FROM seasons s WHERE s.id=? AND s.league_id=? AND
        s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id)`,
          )
          .get(target.seasonId, target.leagueId)
      )
        conflict('The saved season is no longer current.');
    }
    db.prepare("UPDATE league_rerolls SET state='replaying',error=NULL WHERE id=?").run(id);
  } else {
    const prepared = inTransaction(db, () => {
      const scope = rerollScope(db, input.leagueId, input.revision, input.now);
      if (input.unpublishedOnly && scope.seasonIds.length)
        conflict('The league was published. Reload before re-rolling.');
      for (const league of scope.leagueIds)
        if (readLeagueReroll(db, league)) conflict('Finish the pending re-roll first.');
      const id = randomUUID();
      const seed = randomInt(0, 2 ** 32);
      if (!scope.seasonIds.length) {
        onProgress?.({ stage: 'profiles', completed: 0 });
        rerollProfiles(db, scope.teamIds, scope.seasonIds, seed, scope.managerIds);
        return { id, targets: scope.targets, profilesOnly: true };
      }
      onProgress?.({ stage: 'resetting', completed: 0 });
      db.prepare(
        `INSERT INTO league_rerolls(id,league_ids,targets,seed,state,error,created_at,replay_clock)
        VALUES(?,?,?,?,'replaying',NULL,?,?)`,
      ).run(
        id,
        JSON.stringify(scope.leagueIds),
        JSON.stringify(scope.targets),
        seed,
        input.now,
        input.now,
      );
      db.prepare(
        `CREATE TEMP TABLE reroll_record_context AS SELECT * FROM record_candidates
        WHERE league_id NOT IN (SELECT value FROM json_each(?))`,
      ).run(JSON.stringify(scope.leagueIds));
      db.exec(
        'CREATE UNIQUE INDEX reroll_record_key ON reroll_record_context(tier,phase,kind,candidate_id)',
      );
      resetCurrentSeasons(db, input.now, scope.seasonIds);
      // Records span leagues and seasons. Rebuild them from the retained results.
      while (recordsPending(db)) {
        const before = Number(db.prepare('SELECT total_changes() AS n').get()?.n);
        backfillRecords(db, 100);
        if (Number(db.prepare('SELECT total_changes() AS n').get()?.n) === before)
          throw new Error('The retained records could not be rebuilt.');
      }
      // Streak rebuilds can omit the season attached to an unchanged record.
      db.exec(`UPDATE record_candidates AS c SET season_id=(
        SELECT p.season_id FROM reroll_record_context p WHERE p.tier=c.tier AND p.phase=c.phase
        AND p.kind=c.kind AND p.candidate_id=c.candidate_id AND p.league_id=c.league_id AND p.value=c.value
      ) WHERE EXISTS(SELECT 1 FROM reroll_record_context p WHERE p.tier=c.tier AND p.phase=c.phase
        AND p.kind=c.kind AND p.candidate_id=c.candidate_id AND p.league_id=c.league_id AND p.value=c.value);
        DROP TABLE reroll_record_context;`);
      rerollProfiles(db, scope.teamIds, scope.seasonIds, seed);
      return { id, targets: scope.targets, profilesOnly: false };
    });
    if (prepared.profilesOnly) return { id: prepared.id };
    ({ id, targets } = prepared);
  }
  let completed = 0;
  let reportedAt = performance.now();
  onProgress?.({ stage: 'replaying', id, completed });
  try {
    let replayTime = Number(
      db.prepare('SELECT replay_clock FROM league_rerolls WHERE id=?').get(id)?.replay_clock,
    );
    const seasons = JSON.stringify(
      targets.flatMap((target) => Object.keys(target.postseasonThroughSlates)),
    );
    const completedAt = db
      .prepare(
        `SELECT max(r.completed_at) AS at FROM league_game_results r
      JOIN scheduled_games g ON g.id=r.game_id WHERE g.season_id IN (SELECT value FROM json_each(?))`,
      )
      .get(seasons)?.at;
    if (completedAt != null) replayTime = Math.max(replayTime, Number(completedAt) + 1);
    const saveClock = db.prepare(
      'UPDATE league_rerolls SET replay_clock=max(replay_clock,?) WHERE id=?',
    );
    const now = () => replayTime++;
    for (const target of targets) {
      await fastForwardLeague(db, filename, {
        leagueId: target.leagueId,
        limit: target.limit,
        maxSlate: target.maxSlate,
        postseasonThroughSlates: target.postseasonThroughSlates,
        frontiers: target.frontiers,
        signal: new AbortController().signal,
        slatePauseMs: 0,
        now,
        onGamesCompleted: (count) => {
          saveClock.run(replayTime, id);
          completed += count;
          if (performance.now() - reportedAt >= 250) {
            reportedAt = performance.now();
            onProgress?.({ stage: 'replaying', id, completed });
          }
        },
      });
    }
    saveClock.run(replayTime, id);
    db.prepare("UPDATE league_rerolls SET state='complete',error=NULL WHERE id=?").run(id);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Replay failed.';
    db.prepare("UPDATE league_rerolls SET state='failed',error=? WHERE id=?").run(message, id);
    conflict('The league was re-rolled, but replay needs to be resumed.');
  }
  return { id };
}
