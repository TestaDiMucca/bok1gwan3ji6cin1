import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { initializeLeague, readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { reorderRoster } from '#server/application/management/players/rosters';
import { managedTeam } from '#server/application/management/leagues/clubs';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import { startGameWrite, checkpointWrites } from '#server/baseball/league/history/game-checkpoints';
import { readManagedManager, saveManagedManager } from '#server/application/management/managers/editor';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import { resetManagerWorkingPlan } from './repository.ts';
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
  const opening = frozen.fixture.away.managerStrategy!;
  const openingQuality = opening.plan.rotation.map((id) => opening.pitcherQuality?.[id] ?? 0);
  expect(openingQuality).toEqual([...openingQuality].sort((left, right) => right - left));
  const frozenEffects = frozen.fixture.away.managerStrategy?.policy.game;
  expect(frozenEffects?.leadership).toBe(frozen.fixture.away.managerStrategy?.traits.leadership);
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
  expect(frozen.fixture.away.managerStrategy?.policy.game).toEqual(frozenEffects);
  expect(updated.fixture.away.managerStrategy?.policy.game?.tactics).toBe(0.1);
  const standardV14 = freezeGame(db, new Map([[season.id, season]]), game, 1, 'standard-v14');
  expect(standardV14.fixture.away.managerStrategy?.policy.game).toBeUndefined();
  const legacy = freezeGame(db, new Map([[season.id, season]]), game, 1, 'standard-v12');
  expect(legacy.fixture.away.managerStrategy).toBeUndefined();
  expect(freezeGame(db, new Map([[season.id, season]]), game, 1, 'standard-v12')).toEqual(legacy);
});
it('atomically saves preparation, commits a club final once through the writer, and survives restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'manager-strategy-'));
  const { db, season, game, frozen } = setup(directory),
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
    const teamId = short.fixture.away.id;
    const previous = plan(db, teamId);
    const roster = readTeamRoster(db, teamId)!;
    const manager = readSeasonManager(db, season.id, teamId)!;
    const reset = resetManagerWorkingPlan(roster, manager, previous);
    await writer.write([
      {
        sql: 'UPDATE manager_working_plans SET plan=? WHERE season_id=? AND team_id=? AND plan=?',
        values: [JSON.stringify(reset), season.id, teamId, JSON.stringify(previous)],
      },
    ]);
    await writer.write(strategyPreparationWrites(short));
    expect(plan(db, teamId)).toEqual(reset);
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
    expect(plan(db, teamId)).toMatchObject({
      completedGames: 1,
      workingRevision: 1,
      lineup: roster.lineup.map(({ id, position }) => ({ id, position })),
      rotation: roster.rotation.map(({ id }) => id),
      nextDue: roster.rotation.map(({ id }) => id),
    });
    expect(plan(db, teamId).pitchingEvidence).toBeUndefined();
    await writer.write([{ statsGameId: game.id }]);
    expect(plan(db, teamId).completedGames).toBe(1);
    expect(db.prepare('SELECT count(*) AS n FROM manager_strategy_receipts').get()!.n).toBe(2);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    await writer.close();
    db.close();
    using reopened = openLeagueDatabase(directory);
    expect(plan(reopened, teamId).completedGames).toBe(1);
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

it('resets strategy preferences to the roster baseline without clearing game count', () => {
  const { db, season, frozen } = setup();
  using database = db;
  void database;
  for (const write of strategyPreparationWrites(frozen)) db.prepare(write.sql).run(...write.values);
  const teamId = frozen.fixture.away.id;
  const roster = readTeamRoster(db, teamId)!;
  const manager = readSeasonManager(db, season.id, teamId)!;
  const saved = plan(db, teamId);
  const changed: ManagerWorkingPlan = {
    ...saved,
    completedGames: 4,
    lineup: [...saved.lineup].reverse(),
    rotation: [...saved.rotation].reverse(),
    nextDue: [...saved.nextDue].reverse(),
    changedAt: { [saved.lineup[0].id]: 3 },
    temporaryAt: { [saved.lineup[0].id]: 4 },
    deferredStarts: { [saved.rotation[0]]: 2 },
    pitchingEvidence: {
      [saved.rotation[0]]: {
        starts: 1,
        batters: 4,
        outs: 3,
        runs: 1,
        walks: 0,
        strikeouts: 1,
        homeRuns: 0,
        pitches: 15,
      },
    },
  };
  db.prepare('UPDATE manager_working_plans SET plan=? WHERE season_id=? AND team_id=?').run(
    JSON.stringify(changed),
    season.id,
    teamId,
  );
  const reset = resetManagerWorkingPlan(roster, manager, changed);
  expect(reset).toMatchObject({
    completedGames: 4,
    workingRevision: 1,
    lineup: roster.lineup.map(({ id, position }) => ({ id, position })),
    rotation: roster.rotation.map(({ id }) => id),
    nextDue: roster.rotation.map(({ id }) => id),
    changedAt: {},
  });
  expect(reset.pitchingEvidence).toBeUndefined();
  expect(reset.temporaryAt).toBeUndefined();
  expect(reset.deferredStarts).toBeUndefined();
});
