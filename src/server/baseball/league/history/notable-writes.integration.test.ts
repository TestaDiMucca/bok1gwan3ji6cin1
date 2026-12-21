import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { NotableGameTracking } from '#models/game-result';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createWriteQueue, type WriteStatement } from '#server/infrastructure/storage/write-queue';
import { notableGameWrites } from './notable-writes.ts';

it('commits notable records with the final result, rolls back failures and deduplicates retries', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-notable-writes-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 17, preset: 'short' });
    const game = String(
      db.prepare('SELECT id FROM scheduled_games ORDER BY slate,slot LIMIT 1').get()?.id,
    );
    const tracking: NotableGameTracking = {
      status: 'complete',
      fieldersComplete: true,
      plays: [
        {
          kind: 'cycle',
          side: 'away',
          teamId: 'club',
          sequence: 42,
          inning: 7,
          playerId: 'hitter',
        },
      ],
    };
    const initial: WriteStatement[] = [
      {
        sql: `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
        VALUES (?,'{}','{}',0,'final',9,'home',0,0,0,0,0,0)`,
        values: [game],
      },
      {
        sql: "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES (?,1,'{}','{}')",
        values: [game],
      },
      ...notableGameWrites(game, tracking),
    ];
    const writer = createWriteQueue(join(directory, 'world.sqlite'));
    try {
      await expect(
        writer.write([
          ...initial,
          {
            sql: 'UPDATE leagues SET revision=revision WHERE id=?',
            values: ['missing'],
            expectChanges: 1,
          },
        ]),
      ).rejects.toThrow();
      expect(db.prepare('SELECT count(*) AS n FROM league_game_results').get()?.n).toBe(0);
      expect(db.prepare('SELECT count(*) AS n FROM notable_game_tracking').get()?.n).toBe(0);
      expect(db.prepare('SELECT count(*) AS n FROM notable_plays').get()?.n).toBe(0);
      await writer.write(initial);
      await writer.write(notableGameWrites(game, tracking));
      expect(db.prepare('SELECT kind,player_id AS playerId FROM notable_plays').all()).toEqual([
        { kind: 'cycle', playerId: 'hitter' },
      ]);
      expect(
        db
          .prepare('SELECT status,fielders_complete AS fieldersComplete FROM notable_game_tracking')
          .get(),
      ).toEqual({ status: 'complete', fieldersComplete: 1 });
    } finally {
      await writer.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
