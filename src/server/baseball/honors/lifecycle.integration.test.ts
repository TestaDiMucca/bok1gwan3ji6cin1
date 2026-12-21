import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import { startGameWrite, checkpointWrites } from '#server/baseball/league/history/game-checkpoints';
import { processWorldHonors } from './process.ts';
import { nextHonorBoundary } from './clock.ts';
import { recordHonorGame } from './evidence.ts';

it('captures a finalized game once and closes a window without reranking on retry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'baseball-honors-'));
  const db = openLeagueDatabase(dir);
  const writer = createWriteQueue(join(dir, 'world.sqlite'));
  try {
    initializeLeague(db, { seed: 91, preset: 'short' });
    const season = readSeason(db)!;
    const game = db
      .prepare(
        `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
      away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase
      FROM scheduled_games ORDER BY slate,slot LIMIT 1`,
      )
      .get() as unknown as Parameters<typeof freezeGame>[2];
    const now = Date.now();
    const zone = String(db.prepare('SELECT zone FROM world_honor_clock').get()!.zone);
    const cutoff = nextHonorBoundary(now, zone);
    db.prepare('UPDATE world_honor_clock SET window_start=?,next_cutoff=?').run(
      now - 10000,
      cutoff,
    );
    const inputs = freezeGame(db, new Map([[season.id, season]]), game, 1);
    const frozen = {
      ...inputs,
      fixture: { ...inputs.fixture, rules: { ...inputs.fixture.rules, regulationInnings: 1 } },
    };
    const playback = createLeaguePlayback(frozen);
    await writer.write([startGameWrite(game.id, frozen, playback.snapshot())]);
    const events = [];
    while (playback.snapshot().status !== 'final') {
      const event = playback.advance();
      if (event) events.push(event);
    }
    const final = playback.snapshot();
    if (final.status !== 'final') throw new Error('Expected final game.');
    await writer.write(
      checkpointWrites(game.id, 0, events, final, now, playback.pitchingDecisions()),
    );
    const evidence = db
      .prepare('SELECT evidence FROM world_honor_games WHERE game_id=?')
      .get(game.id)!;
    const credits = JSON.parse(String(evidence.evidence)) as {
      playerId: string;
      leagueId: string;
      side: string;
    }[];
    expect(credits.length).toBeGreaterThan(0);
    expect(new Set(credits.map((c) => [c.playerId, c.leagueId, c.side].join('/'))).size).toBe(
      credits.length,
    );
    expect(new Set(credits.map((c) => c.side))).toEqual(new Set(['away', 'home']));
    db.prepare('DELETE FROM league_game_events WHERE game_id=?').run(game.id);
    inTransaction(db, () => {
      recordHonorGame(db, game.id);
      processWorldHonors(db, cutoff);
    });
    const window = db.prepare('SELECT * FROM world_honor_windows WHERE cutoff=?').get(cutoff)!;
    expect(window).toBeTruthy();
    inTransaction(db, () => processWorldHonors(db, cutoff));
    expect(db.prepare('SELECT * FROM world_honor_windows WHERE cutoff=?').get(cutoff)).toEqual(
      window,
    );
    expect(
      db.prepare('SELECT count(*) n FROM world_honor_games WHERE game_id=?').get(game.id)?.n,
    ).toBe(1);
    expect(
      db.prepare('SELECT evidence FROM world_honor_games WHERE game_id=?').get(game.id),
    ).toEqual(evidence);
  } finally {
    await writer.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
