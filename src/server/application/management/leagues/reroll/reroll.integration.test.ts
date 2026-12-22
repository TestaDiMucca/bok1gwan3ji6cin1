import {
  ensureDefaultFarm,
  provisionPendingDefaultFarms,
} from '#server/baseball/farms/provisioning/default-farms';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { readClock } from '#server/baseball/league/clock-repository';
import { rerollLeague } from './operation.ts';
import { readLeagueReroll } from './state.ts';
import { resetFarmDecisionReceipts } from '#server/baseball/farms/decisions/reset';
import { inTransaction } from '#server/infrastructure/storage/database';

it('archives farm move keys so replay can make a different decision', () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-reroll-farm-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    const farm = ensureDefaultFarm(db, 'north-1');
    const game = String(
      db.prepare("SELECT id FROM scheduled_games WHERE season_id='continental-1' LIMIT 1").get()
        ?.id,
    );
    const key = `farm-decision:north-1:${game}:prepare`;
    db.prepare(
      `INSERT INTO farm_decision_receipts(parent_team_id,source_game_id,phase,outcome,completed_at,payload)
      VALUES('north-1',?,'prepare','moved',0,'{}')`,
    ).run(game);
    db.prepare(
      `INSERT INTO farm_move_receipts(operation_key,player_id,from_team_id,to_team_id,slot,reason,completed_at,payload)
      VALUES(?,'north-1-b1',?,'north-1',1,'callup',0,'{}')`,
    ).run(key, farm);
    inTransaction(db, () => resetFarmDecisionReceipts(db, ['continental-1']));
    expect(db.prepare('SELECT operation_key FROM farm_move_receipts').get()?.operation_key).toMatch(
      /^reroll-history\//,
    );
    expect(db.prepare('SELECT count(*) AS n FROM farm_decision_receipts').get()?.n).toBe(0);
    db.prepare(
      `INSERT INTO farm_move_receipts(operation_key,player_id,from_team_id,to_team_id,slot,reason,completed_at,payload)
      VALUES(?,'north-1-b1',?,'north-1',1,'callup',0,'{}')`,
    ).run(key, farm);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 120_000);

it('re-rolls paired profiles and replays progress without rerolling again on resume', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-league-reroll-'));
  try {
    using db = openLeagueDatabase(directory);
    const filename = join(directory, 'world.sqlite');
    initializeLeague(db, { seed: 81, preset: 'short' });
    initializeLeague(db, { seed: 82, preset: 'short', league: 'coastal' });
    const farm = ensureDefaultFarm(db, 'north-1');
    while (provisionPendingDefaultFarms(db, { farmLimit: 1, playerBatchSize: 25 })) {
      // Finish provisioning before checking farm profiles.
    }
    const farmProfiles = () =>
      db
        .prepare(
          `SELECT p.id,p.player FROM players p JOIN player_memberships m
      ON m.player_id=p.id WHERE m.team_id=? AND m.ended_at IS NULL ORDER BY p.id`,
        )
        .all(farm);
    const beforeFarm = farmProfiles();
    expect(beforeFarm.length).toBeGreaterThan(0);
    db.exec(`UPDATE seasons SET partner_season_id=CASE league_id
      WHEN 'continental' THEN 'coastal-1' ELSE 'continental-1' END
      WHERE league_id IN ('continental','coastal')`);
    await fastForwardLeague(db, filename, {
      leagueId: 'continental',
      limit: { kind: 'through-slate', slate: 1 },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    const identity = () =>
      db
        .prepare(
          `SELECT id,role,json_extract(player,'$.name') AS name,
      json_extract(player,'$.portrait') AS portrait,json_extract(player,'$.position') AS position
      FROM players ORDER BY id`,
        )
        .all();
    const profiles = () =>
      db
        .prepare(
          `SELECT p.id,p.player FROM players p JOIN player_memberships m
      ON m.player_id=p.id AND m.ended_at IS NULL WHERE m.team_id IN
      (SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='continental')
      ORDER BY p.id`,
        )
        .all();
    const schedule = () =>
      db
        .prepare(
          `SELECT id,season_id,away_season_id,slate,slot,scheduled_at
      FROM scheduled_games WHERE phase='regular' ORDER BY id`,
        )
        .all();
    const before = { identity: identity(), profiles: profiles(), schedule: schedule() };
    const revision = Number(
      db.prepare("SELECT revision FROM leagues WHERE id='continental'").get()?.revision,
    );
    const result = await rerollLeague(db, filename, {
      leagueId: 'continental',
      revision,
      now: Date.now(),
    }).catch((error: unknown) => {
      throw new Error(`Replay failed: ${readLeagueReroll(db, 'continental')?.error}`, {
        cause: error,
      });
    });
    expect(identity()).toEqual(before.identity);
    expect(profiles()).not.toEqual(before.profiles);
    expect(farmProfiles()).not.toEqual(beforeFarm);
    expect(schedule()).toEqual(before.schedule);
    expect(readClock(db, 'continental-1')?.slate).toBe(2);
    expect(readClock(db, 'coastal-1')?.slate).toBe(2);
    expect(readLeagueReroll(db, 'continental')).toBeNull();
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    const after = profiles();
    db.prepare("UPDATE league_rerolls SET state='failed' WHERE id=?").run(result.id);
    await rerollLeague(db, filename, {
      leagueId: 'coastal',
      revision: 0,
      now: Date.now(),
      resumeId: result.id,
    });
    expect(profiles()).toEqual(after);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 120_000);

it('rejects stale and asymmetric requests without changing results or profiles', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-reroll-guard-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    initializeLeague(db, { seed: 82, preset: 'short', league: 'coastal' });
    const revision = Number(
      db.prepare("SELECT revision FROM leagues WHERE id='continental'").get()?.revision,
    );
    const profiles = () => db.prepare('SELECT id,player FROM players ORDER BY id').all();
    const before = profiles();
    const input = { leagueId: 'continental', revision, now: Date.now() };
    await expect(
      rerollLeague(db, join(directory, 'world.sqlite'), { ...input, revision: revision + 1 }),
    ).rejects.toThrow();
    await expect(
      rerollLeague(db, join(directory, 'world.sqlite'), { ...input, unpublishedOnly: true }),
    ).rejects.toThrow('published');
    db.exec("UPDATE seasons SET partner_season_id='continental-1' WHERE id='coastal-1'");
    await expect(rerollLeague(db, join(directory, 'world.sqlite'), input)).rejects.toThrow();
    expect(profiles()).toEqual(before);
    expect(db.prepare('SELECT count(*) AS n FROM league_rerolls').get()?.n).toBe(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 120_000);

it('preserves an independent league and its records when resetting one league', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-reroll-independent-'));
  try {
    using db = openLeagueDatabase(directory);
    const filename = join(directory, 'world.sqlite');
    initializeLeague(db, { seed: 81, preset: 'short' });
    initializeLeague(db, { seed: 82, preset: 'short', league: 'coastal' });
    for (const leagueId of ['continental', 'coastal']) {
      await fastForwardLeague(db, filename, {
        leagueId,
        limit: { kind: 'through-slate', slate: 1 },
        signal: new AbortController().signal,
        slatePauseMs: 0,
      });
    }
    const unrelated = () => ({
      games: db
        .prepare(
          `SELECT r.* FROM league_game_results r JOIN scheduled_games g
        ON g.id=r.game_id WHERE g.season_id='coastal-1' ORDER BY r.game_id`,
        )
        .all(),
      players: db
        .prepare(
          `SELECT p.id,p.player FROM players p JOIN player_memberships m
        ON m.player_id=p.id JOIN teams t ON t.id=m.team_id JOIN divisions d ON d.id=t.division_id
        WHERE d.league_id='coastal' AND m.ended_at IS NULL ORDER BY p.id`,
        )
        .all(),
      records: db
        .prepare(
          "SELECT * FROM record_candidates WHERE league_id='coastal' ORDER BY kind,candidate_id",
        )
        .all(),
    });
    const before = unrelated();
    expect(before.games.length).toBeGreaterThan(0);
    expect(before.records.length).toBeGreaterThan(0);
    const revision = Number(
      db.prepare("SELECT revision FROM leagues WHERE id='continental'").get()?.revision,
    );
    const selected = () =>
      db
        .prepare(
          `SELECT r.* FROM league_game_results r JOIN scheduled_games g
        ON g.id=r.game_id WHERE g.season_id='continental-1' ORDER BY r.game_id`,
        )
        .all();
    const selectedBefore = selected();
    db.exec(`CREATE TRIGGER interrupt_profiles BEFORE UPDATE OF player ON players
      WHEN OLD.id='north-1-b1' BEGIN SELECT RAISE(ABORT,'profile failure'); END`);
    await expect(
      rerollLeague(db, filename, { leagueId: 'continental', revision, now: Date.now() }),
    ).rejects.toThrow('profile failure');
    expect(selected()).toEqual(selectedBefore);
    expect(unrelated()).toEqual(before);
    expect(readLeagueReroll(db, 'continental')).toBeNull();
    db.exec('DROP TRIGGER interrupt_profiles');
    await rerollLeague(db, filename, { leagueId: 'continental', revision, now: Date.now() });
    expect(unrelated()).toEqual(before);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 120_000);

it('preserves a partially played dated slate even when more games are due', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-reroll-partial-'));
  try {
    using db = openLeagueDatabase(directory);
    const filename = join(directory, 'world.sqlite');
    initializeLeague(db, {
      seed: 81,
      preset: 'short',
      mode: 'real-time',
      openingDate: '2000-01-01',
    });
    const now = Date.now();
    const first = String(
      db.prepare('SELECT id FROM scheduled_games ORDER BY slate,slot LIMIT 1').get()?.id,
    );
    db.prepare('UPDATE scheduled_games SET scheduled_at=?').run(now + 60_000);
    db.prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?').run(now, first);
    await fastForwardLeague(db, filename, {
      leagueId: 'continental',
      limit: { kind: 'through-now', instant: now },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    db.exec('UPDATE scheduled_games SET scheduled_at=0 WHERE slate=1');
    const revision = Number(
      db.prepare("SELECT revision FROM leagues WHERE id='continental'").get()?.revision,
    );
    await rerollLeague(db, filename, { leagueId: 'continental', revision, now });
    expect(db.prepare('SELECT game_id FROM league_game_results').all()).toEqual([
      { game_id: first },
    ]);
    expect(readClock(db, 'continental-1')?.slate).toBe(1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 120_000);

it('keeps a failed replay resumable without rolling profiles a second time', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-reroll-resume-'));
  try {
    using db = openLeagueDatabase(directory);
    const filename = join(directory, 'world.sqlite');
    initializeLeague(db, { seed: 81, preset: 'short' });
    await fastForwardLeague(db, filename, {
      leagueId: 'continental',
      limit: { kind: 'through-slate', slate: 1 },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    const revision = Number(
      db.prepare("SELECT revision FROM leagues WHERE id='continental'").get()?.revision,
    );
    db.exec(`CREATE TRIGGER interrupt_reroll BEFORE INSERT ON league_game_results
      BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
    await expect(
      rerollLeague(db, filename, { leagueId: 'continental', revision, now: Date.now() }),
    ).rejects.toThrow('replay needs to be resumed');
    const pending = readLeagueReroll(db, 'continental');
    expect(pending?.state).toBe('failed');
    const profiles = () => db.prepare('SELECT id,player FROM players ORDER BY id').all();
    const before = profiles();
    const clock = Number(
      db.prepare('SELECT replay_clock FROM league_rerolls WHERE id=?').get(pending!.id)
        ?.replay_clock,
    );
    db.exec('DROP TRIGGER interrupt_reroll');
    try {
      await rerollLeague(db, filename, {
        leagueId: 'continental',
        revision,
        now: Date.now() + 60_000,
        resumeId: pending!.id,
      });
    } catch (error) {
      throw new Error(`Replay failed: ${readLeagueReroll(db, 'continental')?.error}`, {
        cause: error,
      });
    }
    expect(profiles()).toEqual(before);
    expect(readLeagueReroll(db, 'continental')).toBeNull();
    expect(readClock(db, 'continental-1')?.slate).toBe(2);
    expect(
      Number(
        db.prepare('SELECT replay_clock FROM league_rerolls WHERE id=?').get(pending!.id)
          ?.replay_clock,
      ),
    ).toBeGreaterThanOrEqual(clock);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 120_000);
