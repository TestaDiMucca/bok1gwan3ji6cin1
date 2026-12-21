import type { DatabaseSync } from 'node:sqlite';
import { honorClock, nextHonorBoundary } from './clock.ts';
import { rankWorldHonors, honorPolicy } from './ranking.ts';
import { hallElection, hallPolicy } from './hall.ts';
import type { HonorContribution } from './evidence.ts';
import {
  headlineTitle,
  playerLink,
  publicHeadlinePlayerName,
  writeHeadline,
} from '#server/world/news/headlines';

function contributions(db: DatabaseSync, start: number, cutoff: number) {
  return db
    .prepare(
      'SELECT game_id,evidence FROM world_honor_games WHERE completed_at>=? AND completed_at<? ORDER BY completed_at,game_id',
    )
    .all(start, cutoff)
    .map((r) => ({
      id: String(r.game_id),
      contributions: JSON.parse(String(r.evidence)) as HonorContribution[],
    }));
}

/** Close windows in order inside the writer transaction, after all finalized game credits exist. */
export function processWorldHonors(db: DatabaseSync, now: number) {
  if (!db.isTransaction) throw new Error('World honors require a writer transaction.');
  const clock = honorClock(db, now);
  let { start, cutoff } = clock;
  while (cutoff <= now) {
    const pending = db
      .prepare(
        `SELECT 1 FROM league_game_results r JOIN league_game_runs run ON run.game_id=r.game_id
      WHERE r.completed_at>=? AND r.completed_at<? AND r.counts_stats=1 AND r.forfeiting_side IS NULL
        AND (json_type(run.inputs,'$.honorContext.home')='object' OR json_type(run.inputs,'$.honorContext.away')='object')
        AND NOT EXISTS(SELECT 1 FROM world_honor_games h WHERE h.game_id=r.game_id) LIMIT 1`,
      )
      .get(start, cutoff);
    if (pending) break;
    closeWindow(db, start, cutoff, clock.zone);
    start = cutoff;
    cutoff = nextHonorBoundary(cutoff, clock.zone);
    db.prepare('UPDATE world_honor_clock SET window_start=?,next_cutoff=? WHERE id=1').run(
      start,
      cutoff,
    );
  }
}

function closeWindow(db: DatabaseSync, start: number, cutoff: number, zone: string) {
  if (db.prepare('SELECT 1 FROM world_honor_windows WHERE cutoff=?').get(cutoff)) return;
  const ranks = rankWorldHonors(contributions(db, start, cutoff));
  db.prepare('INSERT INTO world_honor_windows VALUES(?,?,?,?,?)').run(
    cutoff,
    start,
    honorPolicy.version,
    JSON.stringify(ranks),
    JSON.stringify({}),
  );
  const winners = new Map<string, { playerId: string; category: string; scopes: string[] }>();
  const insert = db.prepare('INSERT INTO world_honors VALUES(?,?,?,?,?)');
  for (const [scope, categories] of Object.entries(ranks))
    for (const [category, ranked] of Object.entries(categories)) {
      const winner = ranked?.[0];
      if (!winner) continue;
      insert.run(cutoff, scope, category, winner.playerId, JSON.stringify(winner));
      const key = category + '/' + winner.playerId;
      const record = winners.get(key) ?? { playerId: winner.playerId, category, scopes: [] };
      record.scopes.push(scope);
      winners.set(key, record);
    }
  for (const { playerId, category, scopes } of winners.values()) {
    const name = publicHeadlinePlayerName(db, playerId);
    if (!name) continue;
    const id = `world-honor:${cutoff}:${category}:${playerId}`;
    const award = `${scopes.includes('overall') && scopes.length > 1 ? 'World and ecosystem' : scopes.includes('overall') ? 'World' : 'Ecosystem'} ${category.toUpperCase()}`;
    writeHeadline(db, {
      id,
      kind: 'worldHonor',
      now: cutoff,
      title: headlineTitle('worldHonor', id, { award, recipient: name }),
      links: [playerLink(playerId, name)],
    });
  }
  const election = hallElection(db, cutoff, zone);
  db.prepare('UPDATE world_honor_windows SET election=? WHERE cutoff=?').run(
    JSON.stringify({ policy: hallPolicy.version, ...election }),
    cutoff,
  );
  const induct = db.prepare('INSERT INTO hall_inductions VALUES(?,?,?)');
  for (const playerId of election.inducted) {
    const evidence = election.evidence.find((e) => e.playerId === playerId)!;
    induct.run(playerId, cutoff, JSON.stringify(evidence));
    const name = publicHeadlinePlayerName(db, playerId);
    if (!name) continue;
    const id = `hall-induction:${playerId}`;
    writeHeadline(db, {
      id,
      kind: 'hallInduction',
      now: cutoff,
      title: headlineTitle('hallInduction', id, { recipient: name }),
      links: [playerLink(playerId, name)],
    });
  }
}
