import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { tuningForNewGame } from '#data/simulation/season-engine';
import type { GameEvent } from '#models/game-result';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import {
  checkpointWrites,
  readStoredGame,
  startGameWrite,
} from '#server/baseball/league/history/game-checkpoints';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import { readInjuredList, readInjuredPlayerIds } from './injured-list.ts';
import { initializeLeague, readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';

it('takes compatible tuning on the next freeze and retains the previous inputs and injury through restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-injury-replay-'));
  const filename = join(directory, 'world.sqlite');
  try {
    using database = openLeagueDatabase(directory);
    initializeLeague(database, { seed: 24, preset: 'short' });
    // Keep the injured player on the ordinary club for this restart test.
    database.exec('UPDATE club_farm_links SET active=0');
    database.exec("UPDATE seasons SET engine=7,scorer_version=3,tuning_profile='standard-v6'");
    const game = database
      .prepare(
        'SELECT id,away_team_id AS away,home_team_id AS home FROM scheduled_games ORDER BY slate,slot LIMIT 1',
      )
      .get()!;
    const id = String(game.id);
    const away = readTeamRoster(database, String(game.away))!;
    const home = readTeamRoster(database, String(game.home))!;
    const inputs = leagueGameInputs({
      away: { roster: away, gameNumber: 1 },
      home: { roster: home, gameNumber: 1 },
      seed: 28,
      rules: JSON.parse(readSeason(database)!.rules),
      phase: 'regular',
      engine: 7,
      tuningProfile: 'standard-v5',
    });
    const zero = { chance: 0, gamesOut: [2, 2] } as const;
    const frozen: FrozenGame = {
      ...inputs,
      engine: 7,
      tuning: {
        ...inputs.tuning,
        injuries: {
          version: 1,
          pitcher: zero,
          runner: zero,
          fielder: zero,
          batter: { chance: 0.025, gamesOut: [2, 2] },
        },
      },
    };
    const playback = createPlayback(frozen);
    const writer = createWriteQueue(filename);
    const playerId = away.lineup[1].id;
    try {
      await writer.write([startGameWrite(id, frozen, playback.snapshot())]);
      const events: GameEvent[] = [];
      for (let pitch = 0; pitch < 8; pitch++) events.push(playback.advance()!);
      expect(events.at(-1)?.injuries).toEqual([expect.objectContaining({ playerId, gamesOut: 2 })]);
      await writer.write(checkpointWrites(id, 0, events, playback.snapshot(), 1));
      expect(readInjuredList(database, away.team.id)).toEqual([
        expect.objectContaining({ id: playerId, gamesRemaining: 2 }),
      ]);
    } finally {
      await writer.close();
    }

    const saved = readStoredGame(database, id)!;
    expect(readInjuredList(database, away.team.id)[0]?.gamesRemaining).toBe(2);
    const listed = readInjuredList(database, away.team.id).map(({ id }) => id);
    expect(readInjuredPlayerIds(database, [...listed, 'missing'])).toEqual(new Set(listed));
    const advance = (slate: number) =>
      fastForwardLeague(database, filename, {
        leagueId: 'continental',
        limit: { kind: 'through-slate', slate },
        signal: new AbortController().signal,
        slatePauseMs: 0,
      });
    expect(await advance(1)).toBe(5);
    expect(readStoredGame(database, id)?.inputs).toBe(saved.inputs);
    expect(readInjuredList(database, away.team.id)[0]?.gamesRemaining).toBe(2);

    await advance(2);
    const next = database
      .prepare(
        'SELECT id FROM scheduled_games WHERE slate=2 AND (home_team_id=? OR away_team_id=?)',
      )
      .get(away.team.id, away.team.id)!;
    const input = JSON.parse(readStoredGame(database, String(next.id))!.inputs) as FrozenGame;
    expect(input.engine).toBe(frozen.engine);
    expect(input.tuningProfile).toBe(tuningForNewGame(frozen.engine, 'standard-v6'));
    expect(input.tuning.staff?.substitutions).toBeDefined();
    expect(input.tuning.injuries).toMatchObject({ version: 1 });
    expect(readSeason(database)?.tuningProfile).toBe('standard-v6');
    const club = input.fixture[input.fixture.away.id === away.team.id ? 'away' : 'home'];
    expect(club.lineup.some(({ id }) => id === playerId)).toBe(false);
    expect(club.available?.bench.some(({ id }) => id === playerId)).toBe(false);
    expect(
      readInjuredList(database, away.team.id).find(({ id }) => id === playerId)?.gamesRemaining,
    ).toBe(1);
    await advance(3);
    expect(readInjuredList(database, away.team.id).some(({ id }) => id === playerId)).toBe(false);
    expect(
      database
        .prepare(
          'SELECT count(*) AS injuries FROM player_injuries WHERE originating_game_id=? AND player_id=?',
        )
        .get(id, playerId)?.injuries,
    ).toBe(1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
