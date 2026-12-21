import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { initializeLeague, readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import {
  resultWrite,
  scoutingWrite,
  startGameWrite,
} from '#server/baseball/league/history/game-checkpoints';
import { readScoutingReport } from './repository.ts';
import { seasonScoutingInputs } from './season-inputs.ts';
import { resetCurrentSeasons } from '#server/application/management/world/world-maintenance';
import { readPlayerCareer } from '#server/baseball/league/stats/career/career-repository';
import Fastify from 'fastify';
import { registerLeague } from '#server/web/routes/league/routes';
import { latestCompletedEvidence } from '#server/baseball/offseason/snapshots/evidence';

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

it('preserves archived scouting and other leagues when a season reset is retried', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-scouting-reset-'));
  const file = join(directory, 'world.sqlite');
  let db = openLeagueDatabase(directory);
  let writer = createWriteQueue(file);
  try {
    initializeLeague(db, { seed: 2001, preset: 'short' });
    initializeLeague(db, { seed: 2002, preset: 'short', league: 'coastal' });
    const game = String(
      db
        .prepare(
          "SELECT id FROM scheduled_games WHERE season_id='continental-1' ORDER BY slate,slot LIMIT 1",
        )
        .get()!.id,
    );
    db.exec(
      "UPDATE seasons SET scheduling_mode='monthly',calendar_time_zone='UTC' WHERE id='continental-1'; UPDATE leagues SET archived=1 WHERE id='coastal'",
    );
    db.prepare("UPDATE scheduled_games SET scheduled_at=? WHERE season_id='continental-1'").run(
      Date.parse('2026-12-10T18:00:00Z'),
    );
    db.prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?').run(
      Date.parse('2026-12-08T18:00:00Z'),
      game,
    );
    await writer.write(finalWrites(db, game));
    const row = db
      .prepare(
        `SELECT * FROM scouting_evaluations WHERE season_id='continental-1'
        AND player_id=(SELECT json_extract(box_score,'$.away.batting[0].playerId')
          FROM league_game_results WHERE game_id=?)`,
      )
      .get(game)!;
    const player = String(row.player_id);
    db.exec(
      "UPDATE seasons SET number=2 WHERE id='continental-1'; INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile,schedule_published) SELECT 'continental-history',league_id,1,seed,preset,rules,tuning_profile,1 FROM seasons WHERE id='continental-1'",
    );
    db.prepare(
      `INSERT INTO scouting_evaluations
      SELECT 'continental-history',league_id,player_id,grade,games,model_version,
      json_set(public_report,'$.seasonId','continental-history'),private_evaluation
      FROM scouting_evaluations WHERE season_id='continental-1'`,
    ).run();
    db.exec(`INSERT INTO scouting_refreshes SELECT 'continental-history',period,games
      FROM scouting_refreshes WHERE season_id='continental-1';
      INSERT INTO scouting_evaluations SELECT 'coastal-1','coastal',player_id,grade,games,model_version,
      json_set(public_report,'$.seasonId','coastal-1','$.leagueId','coastal'),private_evaluation
      FROM scouting_evaluations WHERE season_id='continental-1' LIMIT 1;
      INSERT INTO scouting_refreshes VALUES('coastal-1','saved',1);
      CREATE TEMP TRIGGER fail_reset BEFORE DELETE ON scouting_refreshes
      BEGIN SELECT RAISE(ABORT,'reset failed'); END;`);
    // Preserve the completed game as real evidence for the archived season.
    db.prepare("UPDATE scheduled_games SET season_id='continental-history' WHERE id=?").run(game);
    const currentGame = String(
      db
        .prepare(
          "SELECT id FROM scheduled_games WHERE season_id='continental-1' ORDER BY slate,slot LIMIT 1",
        )
        .get()!.id,
    );
    db.prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?').run(
      Date.parse('2026-12-08T18:00:00Z'),
      currentGame,
    );
    const evidence = latestCompletedEvidence(db, player);
    expect(evidence).toMatchObject({
      seasonId: 'continental-history',
      report: { seasonId: 'continental-history' },
    });
    expect(evidence?.sample).toBeDefined();
    const evaluations = () =>
      db.prepare('SELECT * FROM scouting_evaluations ORDER BY season_id,player_id').all();
    const receipts = () =>
      db.prepare('SELECT * FROM scouting_refreshes ORDER BY season_id,period').all();
    const before = evaluations(),
      beforeReceipts = receipts();
    expect(() => resetCurrentSeasons(db, 1234)).toThrow('reset failed');
    expect(evaluations()).toEqual(before);
    expect(receipts()).toEqual(beforeReceipts);
    db.exec('DROP TRIGGER fail_reset');
    const historical = readPlayerCareer(db, player, 'continental', 1)?.scouting;
    expect(historical?.seasonId).toBe('continental-history');
    resetCurrentSeasons(db, 1234);
    await writer.close();
    db.close();
    db = openLeagueDatabase(directory);
    writer = createWriteQueue(file);
    expect(readPlayerCareer(db, player, 'continental', 1)?.scouting).toEqual(historical);
    expect(latestCompletedEvidence(db, player)).toEqual(evidence);
    expect(evaluations()).toEqual(before.filter((r) => r.season_id !== 'continental-1'));
    expect(receipts()).toEqual(beforeReceipts.filter((r) => r.season_id !== 'continental-1'));
    await writer.write(finalWrites(db, currentGame));
    expect(readScoutingReport(db, 'continental', player, 2)).toBeDefined();
    expect(readPlayerCareer(db, player, 'continental', 1)?.scouting).toEqual(historical);
    const app = Fastify();
    try {
      registerLeague(app, db);
      const response = await app.inject(
        `/api/leagues/continental/players/${player}/career?season=1`,
      );
      expect(response.statusCode).toBe(200);
      expect(response.json().scouting).toEqual(historical);
      expect(response.body).not.toMatch(/private_evaluation|worthScore|totalWAR|potential/);
    } finally {
      await app.close();
    }
  } finally {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
