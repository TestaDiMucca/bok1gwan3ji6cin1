import { setImmediate as yieldLoop } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { initializeLeague, readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import { createLeaguePlayback } from './league-playback.ts';
import { restoreCursor } from './slate-playback.ts';

it('cancels a long restore and reproduces the checkpoint and decisions on retry', async () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 85, preset: 'short' });
  const game = db.prepare('SELECT * FROM scheduled_games LIMIT 1').get()!;
  const frozen = {
    ...leagueGameInputs({
      away: { roster: readTeamRoster(db, String(game.away_team_id))!, gameNumber: 1 },
      home: { roster: readTeamRoster(db, String(game.home_team_id))!, gameNumber: 1 },
      rules: JSON.parse(readSeason(db)!.rules),
      seed: 42,
      phase: 'regular',
      tuningProfile: 'standard-v8',
      engine: 7,
    }),
    engine: 7 as const,
  };
  const reference = createLeaguePlayback(frozen);
  for (let i = 0; i < 150; i++) reference.advance();
  const checkpoint = reference.snapshot();
  const controller = new AbortController();
  const abort = yieldLoop().then(() => controller.abort());
  let elapsed = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => (elapsed += 20));
  try {
    await expect(
      restoreCursor(createLeaguePlayback(frozen), 300, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  } finally {
    clock.mockRestore();
    await abort;
  }
  const restored = createLeaguePlayback(frozen);
  await restoreCursor(restored, 150, new AbortController().signal);
  expect(restored.snapshot()).toEqual(checkpoint);
  for (let i = 0; i < 10; i++) expect(restored.advance()).toEqual(reference.advance());
  expect(restored.pitchingDecisions()).toEqual(reference.pitchingDecisions());
});
