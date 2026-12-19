import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { initializeLeague, readSeason, readTeamRoster } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { createWriteQueue } from '#server/storage/write-queue';
import { leagueGameInputs } from '#server/league/game/game-inputs';
import { createPlayback } from '#server/games/playback';
import {
  resultWrite,
  scoutingWrite,
  startGameWrite,
} from '#server/league/history/game-checkpoints';
import { readScoutingReport } from './repository.ts';
import { seasonScoutingInputs } from './season-inputs.ts';

function finalWrites(db: DatabaseSync, id: string) {
  const game = db
    .prepare('SELECT away_team_id,home_team_id FROM scheduled_games WHERE id=?')
    .get(id)!;
  const season = readSeason(db)!;
  const input = leagueGameInputs({
    away: { roster: readTeamRoster(db, String(game.away_team_id))!, gameNumber: 1 },
    home: { roster: readTeamRoster(db, String(game.home_team_id))!, gameNumber: 1 },
    seed: 42,
    rules: JSON.parse(season.rules),
    phase: 'regular',
    tuningProfile: 'standard-v8',
    engine: 7,
  });
  const frozen = { ...input, engine: 7 as const };
  const playback = createPlayback(frozen);
  while (playback.snapshot().status === 'playing') playback.advance();
  const snapshot = playback.snapshot();
  if (snapshot.status !== 'final') throw new Error('Expected a completed fixture');
  return [
    startGameWrite(id, frozen, snapshot),
    resultWrite(id, snapshot.result, 1234),
    scoutingWrite(id),
  ];
}

it('commits a daily review with the last result, rolls it back on failure, and retries after restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-scouting-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 2000, preset: 'short' });
    const ids = db
      .prepare('SELECT id FROM scheduled_games ORDER BY slate,slot LIMIT 2')
      .all()
      .map(({ id }) => String(id));
    db.exec(
      "UPDATE seasons SET scheduling_mode='monthly',calendar_time_zone='America/Los_Angeles'",
    );
    db.prepare('UPDATE scheduled_games SET scheduled_at=?').run(Date.parse('2026-12-10T18:00:00Z'));
    const date = Date.parse('2026-12-08T18:00:00Z');
    ids.forEach((id, i) =>
      db
        .prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?')
        .run(date + i * 7200000, id),
    );
    const file = join(directory, 'world.sqlite');
    let writer = createWriteQueue(file);
    try {
      await writer.write(finalWrites(db, ids[1]));
      expect(db.prepare('SELECT count(*) AS n FROM scouting_evaluations').get()?.n).toBe(0);
      const last = finalWrites(db, ids[0]);
      await expect(
        writer.write([
          ...last,
          { sql: 'UPDATE leagues SET name=name WHERE id=?', values: ['missing'], expectChanges: 1 },
        ]),
      ).rejects.toThrow();
      expect(db.prepare('SELECT count(*) AS n FROM league_game_results').get()?.n).toBe(1);
      expect(db.prepare('SELECT count(*) AS n FROM scouting_refreshes').get()?.n).toBe(0);
      await writer.write(last);
      const records = db.prepare('SELECT * FROM scouting_evaluations ORDER BY player_id').all();
      expect(records.length).toBeGreaterThan(0);
      const inputs = seasonScoutingInputs(db, 'continental-1');
      const selected = records.find(({ player_id }) =>
        inputs.some((p) => p.playerId === player_id && p.totals.batting),
      );
      expect(selected).toBeDefined();
      const report = readScoutingReport(db, 'continental', String(selected!.player_id))!;
      expect(report).toMatchObject({
        seasonId: 'continental-1',
        games: 2,
        scheduledDay: '2026-12-08',
        updatedAt: 1234,
      });
      expect(JSON.parse(String(selected!.private_evaluation))).toHaveProperty('potential');
      expect(JSON.stringify(report)).not.toMatch(/WAR|worthScore|potential|private_evaluation/);
      await writer.close();
      writer = createWriteQueue(file);
      await writer.write([scoutingWrite(ids[0]), scoutingWrite(ids[1])]);
      expect(db.prepare('SELECT * FROM scouting_evaluations ORDER BY player_id').all()).toEqual(
        records,
      );
      expect(db.prepare('SELECT count(*) AS n FROM scouting_refreshes').get()?.n).toBe(1);
      const tomorrow = String(
        db
          .prepare(
            'SELECT id FROM scheduled_games WHERE id NOT IN (?,?) ORDER BY slate,slot LIMIT 1',
          )
          .get(...ids)!.id,
      );
      db.prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?').run(
        Date.parse('2026-12-09T18:00:00Z'),
        tomorrow,
      );
      await writer.write(finalWrites(db, tomorrow));
      const latest = readScoutingReport(db, 'continental', String(selected!.player_id))!;
      expect(latest).toMatchObject({ games: 3, scheduledDay: '2026-12-09' });
      await writer.write([scoutingWrite(ids[0])]);
      expect(readScoutingReport(db, 'continental', String(selected!.player_id))).toEqual(latest);
      expect(db.prepare('SELECT count(*) AS n FROM scouting_refreshes').get()?.n).toBe(2);
      db.exec(`INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile,schedule_published)
        SELECT 'continental-2',league_id,2,seed,preset,rules,tuning_profile,1 FROM seasons WHERE id='continental-1'`);
      expect(readScoutingReport(db, 'continental', String(selected!.player_id))).toBeUndefined();
      expect(readScoutingReport(db, 'continental', String(selected!.player_id), 1)).toEqual(latest);
    } finally {
      await writer.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
