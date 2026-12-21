import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import type { GameEvent } from '#models/game-result';

it('records finals in the writer transaction and rolls back and retries without duplicates', async () => {
  const directory = join(process.cwd(), `.streak-test-${randomUUID()}`);
  const db = openLeagueDatabase(directory);
  const filename = join(directory, 'world.sqlite');
  try {
    initializeLeague(db, { seed: 19, preset: 'short' });
    // Check pre-pitch evidence against the saved v23 game events.
    db.exec("UPDATE seasons SET tuning_profile='standard-v23'");
    const finished = await fastForwardLeague(db, filename, {
      leagueId: 'continental',
      limit: { kind: 'through-slate', slate: 1 },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    expect(finished).toBe(5);
    const tracked = db
      .prepare('SELECT game_id,batting_complete,pitching_evidence FROM league_streak_games')
      .all();
    expect(tracked).toHaveLength(finished);
    expect(tracked.every((game) => game.batting_complete === 1)).toBe(true);
    for (const { game_id } of tracked) {
      const box = JSON.parse(
        String(
          db
            .prepare('SELECT box_score FROM league_game_results WHERE game_id=?')
            .get(String(game_id))?.box_score,
        ),
      );
      const quality = db
        .prepare(
          "SELECT player_id,result FROM league_game_streak_metrics WHERE game_id=? AND metric='quality'",
        )
        .all(String(game_id));
      const starters = [...box.away.pitchingAppearances, ...box.home.pitchingAppearances].filter(
        (appearance: { started: boolean }) => appearance.started,
      );
      expect(quality).toHaveLength(starters.length);
      for (const starter of starters)
        expect(quality).toContainEqual({
          player_id: starter.playerId,
          result: starter.outs >= 18 && starter.details.earnedRuns <= 3 ? '+' : '-',
        });
    }
    const pitching = db
      .prepare('SELECT pitcher_id,actions FROM league_pitching_streak_observations')
      .all();
    const pitchers = new Map<string, boolean>();
    for (const { pitcher_id, actions } of pitching) {
      const id = String(pitcher_id);
      pitchers.set(id, Boolean(pitchers.get(id) || String(actions).includes('?')));
    }
    const unknown = [...pitchers.values()].filter(Boolean).length;
    const usable = pitchers.size - unknown;
    expect(pitchers.size).toBe(pitching.length);
    expect(pitchers.size).toBeGreaterThanOrEqual(10);
    expect(usable, `${usable} usable pitchers; ${unknown} unknown`).toBeGreaterThanOrEqual(
      pitchers.size - 1,
    );
    expect(pitching.some(({ actions }) => String(actions).includes('+'))).toBe(true);
    const prePitchEvidence = JSON.parse(
      String(
        tracked.find((game) => game.game_id === 'continental-1-regular-1-3')?.pitching_evidence,
      ),
    );
    const sourceEvents = db
      .prepare(
        'SELECT event FROM league_game_events WHERE game_id=? AND sequence IN (207,208) ORDER BY sequence',
      )
      .all('continental-1-regular-1-3')
      .map((row) => JSON.parse(String(row.event)) as GameEvent);
    expect(sourceEvents[0].type).toBe('prePitch');
    expect(sourceEvents[1].pitch?.countBefore).toBeDefined();
    expect(
      prePitchEvidence.events.find((event: { sequence: number }) => event.sequence === 207),
    ).toMatchObject({
      pitcherId: sourceEvents[0].pitcherId,
      countBefore: sourceEvents[1].pitch?.countBefore,
    });
    const id = String(tracked[0].game_id);
    const evidence = JSON.parse(String(tracked[0].pitching_evidence));
    expect(evidence).toMatchObject({ status: 'unknown', sourceComplete: true });
    expect(evidence.events.length).toBeGreaterThan(0);
    const original = Number(
      db.prepare('SELECT count(*) AS n FROM league_streak_observations WHERE game_id=?').get(id)?.n,
    );
    const originalPitching = Number(
      db
        .prepare('SELECT count(*) AS n FROM league_pitching_streak_observations WHERE game_id=?')
        .get(id)?.n,
    );
    expect(original).toBeGreaterThan(2);
    expect(originalPitching).toBeGreaterThan(0);

    db.prepare('DELETE FROM league_streak_games WHERE game_id=?').run(id);
    const writer = createWriteQueue(filename);
    try {
      await expect(
        writer.write([
          { statsGameId: id },
          { sql: 'INSERT INTO missing_streak_table VALUES (?)', values: [id] },
        ]),
      ).rejects.toThrow();
      expect(
        db.prepare('SELECT 1 FROM league_streak_games WHERE game_id=?').get(id),
      ).toBeUndefined();
      expect(
        db.prepare('SELECT 1 FROM league_pitching_streak_games WHERE game_id=?').get(id),
      ).toBeUndefined();
      await writer.write([{ statsGameId: id }]);
      await writer.write([{ statsGameId: id }]);
      expect(
        Number(
          db.prepare('SELECT count(*) AS n FROM league_streak_observations WHERE game_id=?').get(id)
            ?.n,
        ),
      ).toBe(original);
      expect(
        Number(
          db
            .prepare(
              'SELECT count(*) AS n FROM league_pitching_streak_observations WHERE game_id=?',
            )
            .get(id)?.n,
        ),
      ).toBe(originalPitching);
      db.prepare('DELETE FROM league_game_events WHERE game_id=?').run(id);
      expect(
        JSON.parse(
          String(
            db.prepare('SELECT pitching_evidence FROM league_streak_games WHERE game_id=?').get(id)
              ?.pitching_evidence,
          ),
        ).events.length,
      ).toBeGreaterThan(0);
    } finally {
      await writer.close();
    }
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
