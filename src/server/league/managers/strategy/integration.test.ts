import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/storage/database';
import { createWriteQueue } from '#server/storage/write-queue';
import { initializeLeague, readSeason } from '#server/league/repository';
import { freezeGame } from '#server/league/analysis/freeze-game';
import { reorderRoster } from '#server/management/players/rosters';
import { managedTeam } from '#server/management/leagues/clubs';
import { readTeamRoster } from '#server/league/repository';
import { createLeaguePlayback } from '#server/league/running/league-playback';
import { startGameWrite, checkpointWrites } from '#server/league/history/game-checkpoints';
import { readManagedManager, saveManagedManager } from '#server/management/managers/editor';
import type { ManagerWorkingPlan } from '#models/league/manager-strategy';
import { strategyPreparationWrites, commitManagerStrategy } from './commits.ts';

function setup(directory?: string) {
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 71, preset: 'short' });
  const season = readSeason(db)!;
  const game = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase FROM scheduled_games ORDER BY slate,slot LIMIT 1`,
    )
    .get() as unknown as Parameters<typeof freezeGame>[2];
  const frozen = freezeGame(db, new Map([[season.id, season]]), game, 1);
  return { db, season, game, frozen };
}
function plan(db: ReturnType<typeof openLeagueDatabase>, team: string): ManagerWorkingPlan {
  return JSON.parse(
    String(db.prepare('SELECT plan FROM manager_working_plans WHERE team_id=?').get(team)!.plan),
  );
}
it('freezes traits and strategies without writes and preserves the old policy path', () => {
  const { db, season, game, frozen } = setup();
  using database = db;
  void database;
  expect(db.prepare('SELECT * FROM manager_working_plans').all()).toEqual([]);
  expect(frozen.fixture.away.managerStrategy?.policy.version).toBe(1);
  const id = frozen.fixture.away.managerStrategy!.managerId!;
  const manager = readManagedManager(db, id),
    saved = saveManagedManager(db, id, {
      ...manager,
      traits: { ...manager.traits, evaluation: 0, tactics: 1 },
    });
  expect(saved.traits?.evaluation).toBe(0);
  const updated = freezeGame(db, new Map([[season.id, season]]), game, 1);
  expect(updated.fixture.away.managerStrategy?.traits.tactics).toBe(1);
  expect(frozen.fixture.away.managerStrategy?.traits).toEqual(manager.traits);
  const legacy = freezeGame(db, new Map([[season.id, season]]), game, 1, 'standard-v12');
  expect(legacy.fixture.away.managerStrategy).toBeUndefined();
  expect(freezeGame(db, new Map([[season.id, season]]), game, 1, 'standard-v12')).toEqual(legacy);
});
it('atomically saves preparation, commits a club final once through the writer, and survives restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'manager-strategy-'));
  const { db, game, frozen } = setup(directory),
    writer = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    const short = {
      ...frozen,
      fixture: { ...frozen.fixture, rules: { ...frozen.fixture.rules, regulationInnings: 1 } },
    };
    const playback = createLeaguePlayback(short);
    const preparation = [
      ...strategyPreparationWrites(short),
      startGameWrite(game.id, short, playback.snapshot()),
    ];
    await expect(
      writer.write([
        ...preparation,
        { sql: 'INSERT INTO nonexistent_table VALUES(1)', values: [] },
      ]),
    ).rejects.toThrow();
    expect(db.prepare('SELECT * FROM manager_working_plans').all()).toEqual([]);
    await writer.write(preparation);
    const events = [];
    while (playback.snapshot().status !== 'final') {
      const event = playback.advance();
      if (event) events.push(event);
    }
    const snapshot = playback.snapshot();
    if (snapshot.status !== 'final') throw new Error('Expected final');
    const final = checkpointWrites(game.id, 0, events, snapshot, 1);
    await expect(
      writer.write([...final, { sql: 'INSERT INTO nonexistent_table VALUES(1)', values: [] }]),
    ).rejects.toThrow();
    expect(plan(db, short.fixture.away.id).completedGames).toBe(0);
    await writer.write(final);
    expect(plan(db, short.fixture.away.id).completedGames).toBe(1);
    await writer.write([{ statsGameId: game.id }]);
    expect(plan(db, short.fixture.away.id).completedGames).toBe(1);
    expect(db.prepare('SELECT count(*) AS n FROM manager_strategy_receipts').get()!.n).toBe(2);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    await writer.close();
    db.close();
    using reopened = openLeagueDatabase(directory);
    expect(plan(reopened, short.fixture.away.id).completedGames).toBe(1);
  } finally {
    await writer.close();
    if (db.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
it('records no-play receipts without consuming games and resets working preferences on baseline edits', () => {
  const { db, season, game, frozen } = setup();
  using database = db;
  void database;
  for (const write of strategyPreparationWrites(frozen)) db.prepare(write.sql).run(...write.values);
  const playback = createLeaguePlayback({
    ...frozen,
    pregameForfeit: { losingSide: 'away', inning: 1, stage: 'pregame', countsStats: false },
  });
  const snapshot = playback.snapshot();
  if (snapshot.status !== 'final') throw new Error('Expected forfeit');
  inTransaction(db, () => {
    db.prepare(startGameWrite(game.id, frozen, snapshot).sql).run(
      ...startGameWrite(game.id, frozen, snapshot).values,
    );
    for (const write of checkpointWrites(game.id, 0, [], snapshot, 1))
      if ('sql' in write) db.prepare(write.sql).run(...write.values);
    commitManagerStrategy(db, game.id, frozen, snapshot.result);
  });
  expect(plan(db, frozen.fixture.away.id).completedGames).toBe(0);
  const before = plan(db, frozen.fixture.away.id);
  const roster = readTeamRoster(db, game.awayId)!;
  reorderRoster(db, game.awayId, {
    revision: managedTeam(db, game.awayId).revision,
    lineup: roster.lineup.map((p) => p.id).reverse(),
    rotation: roster.rotation.map((p) => p.id),
  });
  const changed = freezeGame(db, new Map([[season.id, season]]), game, 1);
  expect(changed.fixture.away.managerStrategy?.plan.baseline).not.toBe(before.baseline);
  expect(changed.fixture.away.managerStrategy?.plan.completedGames).toBe(0);
});

it('persists a repaired preference even when its original editor baseline is unchanged', () => {
  const { db, season, game, frozen } = setup();
  using database = db;
  void database;
  for (const write of strategyPreparationWrites(frozen)) db.prepare(write.sql).run(...write.values);
  const before = plan(db, frozen.fixture.away.id),
    broken = {
      ...before,
      completedGames: 6,
      lineup: before.lineup.map((p, i) => (i === 0 ? { ...p, id: 'removed-reserve' } : p)),
    };
  db.prepare('UPDATE manager_working_plans SET plan=? WHERE team_id=?').run(
    JSON.stringify(broken),
    frozen.fixture.away.id,
  );
  const repaired = freezeGame(db, new Map([[season.id, season]]), game, 1);
  for (const write of strategyPreparationWrites(repaired))
    db.prepare(write.sql).run(...write.values);
  expect(plan(db, frozen.fixture.away.id).lineup).toEqual(before.lineup);
  expect(plan(db, frozen.fixture.away.id).completedGames).toBe(6);
});
