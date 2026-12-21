import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { processWorldHonors } from '#server/baseball/honors/process';
import { coachRecovery } from './recovery.ts';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { GameResult } from '#models/game-result';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { regularScheduleLength } from '#server/baseball/league/scheduling/schedule-repository';

async function compareSeason(seed: number, coaching: boolean) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-coaching-'));
  const db = openLeagueDatabase(directory);
  try {
    initializeLeague(db, { seed, preset: 'short' });
    const season = readSeason(db)!;
    // Screen a full short season in one temporary award window.
    db.prepare('UPDATE world_honor_clock SET window_start=?').run(Date.now() - 1000);
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: season.leagueId,
      limit: { kind: 'through-slate', slate: regularScheduleLength(db, season.id) },
      signal: new AbortController().signal,
      slatePauseMs: 0,
      acceleratedBatchSize: 96,
      differentiation: { modifiers: true, quirks: true },
      transformFrozenGame: coaching
        ? undefined
        : (frozen) => ({
            ...frozen,
            fixture: {
              ...frozen.fixture,
              away: { ...frozen.fixture.away, coaching: undefined },
              home: { ...frozen.fixture.home, coaching: undefined },
            },
          }),
    });
    const recovery = { cold: 0, readiness: 0 };
    let ejections = 0;
    for (const row of db
      .prepare(
        `SELECT run.inputs,run.snapshot FROM league_game_runs run
      JOIN league_game_results r ON r.game_id=run.game_id`,
      )
      .iterate()) {
      const frozen = JSON.parse(String(row.inputs)) as FrozenGame;
      const result = (JSON.parse(String(row.snapshot)) as { result?: GameResult }).result;
      if (result) {
        ejections += result.managerEjections?.length ?? 0;
        for (const allocation of coachRecovery(frozen, result).values())
          recovery[allocation.kind]++;
      }
    }
    const cutoff = Number(
      db.prepare('SELECT next_cutoff FROM world_honor_clock').get()!.next_cutoff,
    );
    inTransaction(db, () => processWorldHonors(db, cutoff));
    const scalar = (sql: string) => db.prepare(sql).get() ?? {};
    return {
      seed,
      coaching,
      games: scalar('SELECT count(*) n FROM league_game_results').n,
      readiness: scalar('SELECT avg(readiness) mean FROM player_readiness'),
      staff: db
        .prepare(
          'SELECT role,count(*) n FROM coach_assignments WHERE ended_at IS NULL GROUP BY role',
        )
        .all(),
      converted: scalar('SELECT count(*) n FROM coaches WHERE source_player_id IS NOT NULL'),
      recovery,
      ejections,
      actingGames: scalar('SELECT count(*) n FROM coach_game_credits'),
      tacticalMoves: scalar(
        "SELECT coalesce(sum(json_extract(moves,'$.tacticalMoves')),0) n FROM coach_game_credits",
      ),
      awards: db
        .prepare(
          "SELECT category,count(*) n FROM world_honors WHERE scope='overall' GROUP BY category",
        )
        .all(),
    };
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

const seeds = process.argv.slice(2).map(Number);
if (seeds.some((seed) => !Number.isSafeInteger(seed))) throw new Error('Use integer seeds.');
for (const seed of seeds.length ? seeds : [71, 92]) {
  for (const coaching of [false, true])
    console.log(JSON.stringify(await compareSeason(seed, coaching)));
}
