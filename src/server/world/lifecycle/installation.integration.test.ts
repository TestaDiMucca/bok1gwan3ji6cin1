import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { createSession, currentSession } from '#server/application/management/accounts';
import { openInstallation } from './installation.ts';
import { openWorldCatalog, worldDirectory } from './catalog.ts';

it('imports credentials, sessions and grants once without changing the existing world or frozen game', () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-installation-'));
  try {
    const source = openLeagueDatabase(directory);
    initializeLeague(source, { seed: 81, preset: 'short' });
    source.exec(`INSERT INTO accounts(id,username,password_hash,role,must_change,revision) VALUES
      ('admin-id','host','preserved-admin-hash','admin',0,4),
      ('editor-id','editor','preserved-editor-hash','editor',0,7);`);
    const admin = source.prepare('SELECT id FROM accounts WHERE id=?').get('admin-id')!;
    const token = createSession(source, admin as unknown as Parameters<typeof createSession>[1]);
    const originalSession = currentSession(source, token);
    const accounts = source.prepare('SELECT * FROM accounts ORDER BY id').all();
    const sessions = source.prepare('SELECT * FROM account_sessions').all();
    const players = source.prepare('SELECT * FROM players ORDER BY id').all();
    const schedule = source.prepare('SELECT * FROM scheduled_games ORDER BY id').all();
    const inputs = '{"engine":6,"fixture":{"id":"preserved-game"},"seed":81}';
    source
      .prepare(
        `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
      VALUES('continental-1-regular-1-1',?,'{}',9,'live',2,'away',1,0,2,0,0,0)`,
      )
      .run(inputs);
    source.close();
    let installation = openInstallation(directory);
    expect(installation.worlds).toHaveLength(1);
    const current = installation.worlds[0]!;
    expect(current.directory).toBe(realpathSync(directory));
    expect(installation.catalog.prepare('SELECT * FROM accounts ORDER BY id').all()).toEqual(
      accounts,
    );
    expect(installation.catalog.prepare('SELECT * FROM account_sessions').all()).toEqual(sessions);
    expect(installation.catalog.prepare('SELECT * FROM world_editors').all()).toEqual([
      { world_id: 'default', account_id: 'editor-id' },
    ]);
    expect(currentSession(current.database, token)).toEqual(originalSession);
    expect(current.database.prepare('SELECT * FROM players ORDER BY id').all()).toEqual(players);
    expect(current.database.prepare('SELECT * FROM scheduled_games ORDER BY id').all()).toEqual(
      schedule,
    );
    expect(current.database.prepare('SELECT inputs,cursor FROM league_game_runs').get()).toEqual({
      inputs,
      cursor: 9,
    });
    expect(current.database.prepare('SELECT count(*) AS total FROM accounts').get()?.total).toBe(0);
    installation.close();
    using original = new DatabaseSync(
      join(directory, 'backups', 'world-before-installation.sqlite'),
      { readOnly: true },
    );
    expect(original.prepare('SELECT * FROM accounts ORDER BY id').all()).toEqual(accounts);
    // Simulate a crash after catalog import but before old-table cleanup. Do not revive a stale account.
    using interrupted = openLeagueDatabase(directory);
    interrupted.exec(
      "INSERT INTO accounts(id,username,password_hash,role) VALUES('stale','stale','obsolete','admin')",
    );
    installation = openInstallation(directory);
    expect(
      installation.catalog.prepare("SELECT 1 FROM accounts WHERE id='stale'").get(),
    ).toBeUndefined();
    expect(
      installation.worlds[0]!.database.prepare('SELECT count(*) AS total FROM accounts').get()
        ?.total,
    ).toBe(0);
    expect(installation.catalog.prepare('SELECT * FROM accounts ORDER BY id').all()).toEqual(
      accounts,
    );
    installation.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('rejects unsupported catalog versions and unsafe directory keys', () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-catalog-version-'));
  try {
    const db = openWorldCatalog(directory);
    db.exec('PRAGMA user_version=999');
    db.close();
    expect(() => openWorldCatalog(directory)).toThrow('newer version');
    expect(() => worldDirectory(directory, { id: '../../elsewhere', isDefault: false })).toThrow(
      'directory key',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('can finish cleanup after a catalog import committed but source cleanup failed', () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-import-retry-'));
  try {
    {
      using source = openLeagueDatabase(directory);
      source.exec(`INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('kept','kept','hash','admin',0);
        CREATE TRIGGER interrupted_cleanup BEFORE DELETE ON accounts BEGIN SELECT RAISE(ABORT,'simulated interruption'); END;`);
    }
    expect(() => openInstallation(directory)).toThrow('simulated interruption');
    {
      using catalog = openWorldCatalog(directory);
      expect(catalog.prepare('SELECT id FROM accounts').all()).toEqual([{ id: 'kept' }]);
      expect(
        catalog.prepare("SELECT auth_imported FROM worlds WHERE id='default'").get()?.auth_imported,
      ).toBe(1);
      using source = openLeagueDatabase(directory);
      expect(source.prepare('SELECT id FROM accounts').all()).toEqual([{ id: 'kept' }]);
      source.exec('DROP TRIGGER interrupted_cleanup');
    }
    const recovered = openInstallation(directory);
    expect(recovered.catalog.prepare('SELECT id FROM accounts').all()).toEqual([{ id: 'kept' }]);
    expect(recovered.worlds[0]!.database.prepare('SELECT id FROM accounts').all()).toEqual([]);
    recovered.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
