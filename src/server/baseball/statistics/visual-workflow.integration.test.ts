import {
  readLeagueWinTimeline,
  readTeamTimeline,
} from '#server/baseball/league/stats/team-timeline';
import Fastify from 'fastify';
import { registerPlayers } from '#server/web/routes/players/routes';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { GameEvent } from '#models/game-result';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import { restoreCursor } from '#server/baseball/league/running/slate-playback';
import { checkpointWrites, startGameWrite } from '#server/baseball/league/history/game-checkpoints';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { readPlayerVisualStats } from './public/visual-stats.ts';
import { backfillVisual } from './visual-backfill.ts';

it('collects the same evidence after resume and verifies retained and pruned backfill', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-visual-workflow-'));
  const db = openLeagueDatabase(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    initializeLeague(db, { seed: 24, preset: 'short' });
    const season = readSeason(db)!;
    const game = db
      .prepare('SELECT * FROM scheduled_games WHERE season_id=? ORDER BY slate,slot LIMIT 1')
      .get(season.id)!;
    const fixture = {
      id: String(game.id),
      seasonId: season.id,
      awaySeasonId: null,
      homeId: String(game.home_team_id),
      awayId: String(game.away_team_id),
      scheduledAt: null,
      phase: 'regular' as const,
    };
    const frozen = freezeGame(db, new Map([[season.id, season]]), fixture, Number(game.slate));
    const initial = createLeaguePlayback(frozen);
    await writer.write([startGameWrite(fixture.id, frozen, initial.snapshot())]);
    const first: GameEvent[] = [];
    for (let i = 0; i < 100 && initial.snapshot().status === 'playing'; i++) {
      const event = initial.advance();
      if (event) first.push(event);
    }
    await writer.write(checkpointWrites(fixture.id, 0, first, initial.snapshot(), 0));
    const resumed = createLeaguePlayback(frozen);
    await restoreCursor(resumed, first.length, new AbortController().signal);
    const rest: GameEvent[] = [];
    while (resumed.snapshot().status === 'playing') {
      const event = resumed.advance();
      if (event) rest.push(event);
    }
    await writer.write(
      checkpointWrites(
        fixture.id,
        first.length,
        rest,
        resumed.snapshot(),
        0,
        resumed.pitchingDecisions(),
        resumed.notablePlays(),
        false,
        resumed.situationalStats(),
        resumed.visualStats(),
      ),
    );
    const timeline = readTeamTimeline(db, 'continental', fixture.homeId, season.number, 'regular');
    const final = resumed.snapshot();
    if (final.status !== 'final') throw new Error('Expected a final game.');
    const wins = readLeagueWinTimeline(db, season.id);
    expect(wins).toEqual(
      expect.arrayContaining([
        {
          teamId: fixture.homeId,
          game: 1,
          wins: Number(final.result.home.runs > final.result.away.runs),
        },
        {
          teamId: fixture.awayId,
          game: 1,
          wins: Number(final.result.away.runs > final.result.home.runs),
        },
      ]),
    );
    expect(timeline).toEqual([
      expect.objectContaining({
        game: 1,
        scored: final.result.home.runs,
        allowed: final.result.away.runs,
        margin: final.result.home.runs - final.result.away.runs,
        opponent: expect.objectContaining({ id: fixture.awayId }),
      }),
    ]);
    expect(
      readTeamTimeline(db, 'continental', fixture.homeId, season.number, 'postseason'),
    ).toEqual([]);
    const evidence = resumed.visualStats()!;
    for (const side of ['away', 'home'] as const) {
      const lines = Object.values(evidence[side]);
      const pitches = lines.flatMap((line) => Object.values(line.pitches));
      const hits = lines.flatMap((line) => Object.values(line.hits));
      expect(pitches.reduce((n, p) => n + p.count, 0)).toBe(final.result[side].pitching.pitches);
      expect(hits.reduce((n, h) => n + h.count, 0)).toBe(final.result[side].hits);
      for (const hit of hits)
        expect(Object.values(hit.bins).reduce((n, count) => n + count, 0)).toBeLessThanOrEqual(
          hit.count,
        );
    }
    const pitcher = Object.entries(evidence.home).find(
      ([, line]) => Object.keys(line.pitches).length,
    )![0];
    const before = readPlayerVisualStats(db, pitcher);
    expect(before?.scopes[0].line.pitches).toEqual(evidence.home[pitcher].pitches);
    const app = Fastify();
    registerPlayers(app, db);
    try {
      const response = await app.inject(`/api/players/${pitcher}/visual-stats`);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual(before);
    } finally {
      await app.close();
    }
    const clear = () => {
      db.prepare('DELETE FROM visual_stats_receipts WHERE game_id=?').run(fixture.id);
      db.prepare('DELETE FROM visual_player_stats WHERE season_id=?').run(season.id);
    };
    inTransaction(db, clear);
    await backfillVisual(db, writer, new AbortController().signal);
    expect(readPlayerVisualStats(db, pitcher)).toEqual(before);
    inTransaction(db, () => {
      clear();
      db.prepare('UPDATE league_game_results SET detail_retained=0 WHERE game_id=?').run(
        fixture.id,
      );
    });
    await backfillVisual(db, writer, new AbortController().signal);
    expect(readPlayerVisualStats(db, pitcher)?.scopes).toEqual([]);
    expect(
      db.prepare('SELECT evidence FROM visual_stats_receipts WHERE game_id=?').get(fixture.id)
        ?.evidence,
    ).toBe(0);
  } finally {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 90000);
