import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { standardV24 } from '#data/simulation/profiles/slice1/standard-v24';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { simulateGame } from '#simulation/game';
import {
  oppositionEvidenceSchema,
  oppositionRunnerEvidenceSchema,
} from '#server/infrastructure/storage/schema/opposition-evidence-schema';
import { rollupOpposition } from '#server/baseball/statistics/summaries/opposition';
import { freezeOppositionReport } from './opposition.ts';

it('freezes observed cues at the cutoff and saves each game once', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE seasons(id TEXT PRIMARY KEY);
      CREATE TABLE league_game_results(game_id TEXT PRIMARY KEY);
      INSERT INTO seasons VALUES('season');
      INSERT INTO league_game_results VALUES('game');`);
    oppositionEvidenceSchema(db);
    oppositionRunnerEvidenceSchema(db);
    const result = simulateGame(exhibitionFixture, exhibitionPitching, standardV24, 9);
    const inputs = JSON.stringify({ tuning: standardV24 });
    const snapshot = JSON.stringify({ result });
    const seasons = { away: 'season', home: 'season' };
    rollupOpposition(db, 'game', inputs, snapshot, seasons, 10);
    rollupOpposition(db, 'game', inputs, snapshot, seasons, 10);
    const player = exhibitionFixture.away.lineup[0];
    const early = freezeOppositionReport(db, exhibitionFixture.away, 'season', 9);
    const current = freezeOppositionReport(db, exhibitionFixture.away, 'season', 10);
    expect(early.players[player.id].season.pitches).toBe(0);
    const pitches = result.plays
      .filter(({ batterId }) => batterId === player.id)
      .flatMap((play) => play.pitches)
      .filter((pitch) => !pitch.intentional).length;
    expect(current.players[player.id].season.pitches).toBe(pitches);
    expect(pitches).toBeGreaterThan(0);
  } finally {
    db.close();
  }
});
