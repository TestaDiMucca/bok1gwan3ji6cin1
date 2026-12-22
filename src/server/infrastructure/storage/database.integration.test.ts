import { neutralUniform } from '#data/portraits/catalog';
import { readSeason } from '#server/baseball/league/repository';
import { readSeasonClubBranding } from '#server/baseball/league/history/season-branding';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { seedLegacyLeague } from './legacy-league-fixture.ts';
import { readSlate } from '#server/baseball/league/scheduling/schedule-repository';
import { applyMigrations, openLeagueDatabase } from './database.ts';
import { migrations, migrateLeagueRerollClock } from './migrations.ts';
import { seasonBrandingSchema } from './schema/season-branding-schema.ts';
import {
  repairTimeProgressionSchema,
  timeProgressionSchema,
} from './schema/time-progression-schema.ts';
import { initializeCivicFigures } from '#server/world/civic/travel';

it.each([120, 121, 122])(
  'repairs time progression in a development world at version %i',
  (version) => {
    using database = new DatabaseSync(':memory:');
    const legacy = [
      ...migrations
        .slice(0, migrations.indexOf(repairTimeProgressionSchema))
        .filter((step) => step !== timeProgressionSchema && step !== repairTimeProgressionSchema),
      'SELECT 1',
    ];
    applyMigrations(database, legacy.slice(0, version));
    database.exec("INSERT INTO players(id,role,player) VALUES('existing','batter','{}')");
    expect(
      database.prepare("SELECT 1 FROM sqlite_schema WHERE name='civic_lifecycle'").get(),
    ).toBeUndefined();

    applyMigrations(database);
    initializeCivicFigures(database, 1, Date.now());
    applyMigrations(database);

    expect(
      database.prepare('SELECT initialized FROM civic_lifecycle WHERE id=1').get()?.initialized,
    ).toBe(1);
    expect(
      database.prepare("SELECT last_tick FROM player_time WHERE player_id='existing'").get(),
    ).toBeTruthy();
    expect(database.prepare('PRAGMA user_version').get()?.user_version).toBe(migrations.length);
  },
);

it.each([['stage', 'stage_until'], ['stage_until']])(
  'repairs missing lifecycle columns %j in an already migrated dev world',
  (...missing) => {
    using database = legacyWorld();
    for (const column of missing)
      database.exec(`ALTER TABLE league_game_runs DROP COLUMN ${column}`);
    database.exec(
      `PRAGMA user_version=${migrations.findIndex((step) => typeof step === 'function' && step.name === 'repairLifecycleColumns')}`,
    );
    applyMigrations(database);
    applyMigrations(database);
    const columns = database
      .prepare('PRAGMA table_info(league_game_runs)')
      .all()
      .map(({ name }) => name);
    expect(columns).toEqual(expect.arrayContaining(['stage', 'stage_until']));
    expect(database.prepare('PRAGMA user_version').get()?.user_version).toBe(migrations.length);
  },
);

it('rolls back a failed migration and can retry from the same schema version', () => {
  const database = openLeagueDatabase();
  try {
    expect(() =>
      applyMigrations(database, [...migrations, 'CREATE TABLE probe (id INTEGER); INVALID;']),
    ).toThrow();
    expect(database.prepare('PRAGMA user_version').get()?.user_version).toBe(migrations.length);
    expect(
      database.prepare("SELECT name FROM sqlite_schema WHERE name = 'probe'").get(),
    ).toBeUndefined();
    const next = [...migrations, 'CREATE TABLE probe (id INTEGER)'];
    applyMigrations(database, next);
    applyMigrations(database, next);
    expect(database.prepare('PRAGMA user_version').get()?.user_version).toBe(next.length);
    expect(() => applyMigrations(database)).toThrow('newer version');
  } finally {
    database.close();
  }
});

it('adds repair queues to worlds that already applied the earlier repair migration', () => {
  using database = new DatabaseSync(':memory:');
  const repairMigration = migrations.findIndex(
    (step) =>
      typeof step === 'string' &&
      step.includes('CREATE TABLE IF NOT EXISTS unsigned_repair_cursors'),
  );
  applyMigrations(database, migrations.slice(0, repairMigration));
  expect(
    database.prepare("SELECT 1 FROM sqlite_schema WHERE name='in_season_roster_repairs'").get(),
  ).toBeUndefined();
  applyMigrations(database);
  applyMigrations(database);
  for (const table of ['in_season_roster_repairs', 'unsigned_repair_cursors']) {
    expect(database.prepare('SELECT 1 FROM sqlite_schema WHERE name=?').get(table)).toBeTruthy();
  }
});

it('adds the Quarter preset without losing existing seasons or foreign-key references', () => {
  using database = new DatabaseSync(':memory:');
  const previousMigrations = migrations.slice(
    0,
    migrations.findIndex(
      (step) => typeof step === 'function' && step.name === 'allowQuarterSeasonPreset',
    ),
  );
  applyMigrations(database, previousMigrations);
  database.exec(`
    INSERT INTO leagues(id,name) VALUES('league','League');
    INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
      VALUES('full-season','league',1,1,'full','{}','standard-v1'),
            ('short-season','league',2,1,'short','{}','standard-v1');
    INSERT INTO season_playoffs(season_id,seeds) VALUES('full-season','{}');
  `);

  applyMigrations(database);

  expect(
    database
      .prepare('SELECT id,preset,preset_override AS presetOverride FROM seasons ORDER BY number')
      .all(),
  ).toEqual([
    { id: 'full-season', preset: 'full', presetOverride: null },
    { id: 'short-season', preset: 'short', presetOverride: null },
  ]);
  expect(database.prepare('SELECT season_id FROM season_playoffs').get()).toEqual({
    season_id: 'full-season',
  });
  database
    .prepare(
      `INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
       VALUES('quarter-season','league',3,1,'full','{}','standard-v1')`,
    )
    .run();
  database.prepare("UPDATE seasons SET preset_override='quarter' WHERE id='quarter-season'").run();
  expect(readSeason(database, 'league', 3)?.preset).toBe('quarter');
  expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('upgrades an early slate-runner save and retains its live and final inning totals', () => {
  const database = new DatabaseSync(':memory:');
  try {
    const earlySchema = migrations[3].replace('completed_at INTEGER NOT NULL,', '');
    applyMigrations(database, [...migrations.slice(0, 3), earlySchema]);
    seedLegacyLeague(database, 2000);
    const insert = database.prepare(`
      INSERT INTO league_game_runs (game_id, inputs, snapshot, cursor, status, inning, batting,
        away_runs, home_runs, away_hits, home_hits, away_errors, home_errors)
      VALUES (?, '{}', ?, 1, ?, 1, 'home', 2, 0, 3, 0, 0, 0)
    `);
    const scores = { away: { innings: [2, null] }, home: { innings: [null, null] } };
    insert.run('continental-1-regular-1-1', JSON.stringify({ lineScore: scores }), 'live');
    insert.run('continental-1-regular-1-2', JSON.stringify({ result: scores }), 'final');
    applyMigrations(database);
    expect(
      database
        .prepare('PRAGMA table_info(league_game_results)')
        .all()
        .map(({ name }) => name),
    ).toContain('completed_at');
    const slate = readSlate(database, 'continental-1', 1);
    expect(slate?.games.slice(0, 2).map(({ status }) => status?.away.innings)).toEqual([
      [2, null],
      [2, null],
    ]);
    expect(slate?.games[0].status?.home.innings).toEqual([null, null]);
  } finally {
    database.close();
  }
});

it('preserves the recorded engine and pins legacy scoring when expanding the season engine constraint', () => {
  const database = new DatabaseSync(':memory:');
  try {
    applyMigrations(database, migrations.slice(0, 4));
    seedLegacyLeague(database, 2000);
    applyMigrations(database, migrations.slice(0, 8));
    database.exec("UPDATE seasons SET engine = 2, tuning_profile = 'standard-v2'");
    applyMigrations(database);
    expect(
      database.prepare('SELECT engine, scorer_version, tuning_profile FROM seasons').get(),
    ).toEqual({ engine: 2, scorer_version: 1, tuning_profile: 'standard-v2' });
    const names = database.prepare('SELECT display_name,abbreviation FROM seasons');
    const identity = names.get();
    expect(identity).toMatchObject({
      display_name: expect.stringMatching(/ Series$/),
      abbreviation: expect.stringMatching(/^[A-Z]{3}$/),
    });
    applyMigrations(database);
    expect(names.get()).toEqual(identity);
    expect(
      database.prepare('SELECT count(*) AS games FROM season_schedule').get()?.games,
    ).toBeGreaterThan(0);
    expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(() => database.exec('UPDATE seasons SET engine = 10')).toThrow();
    expect(() => database.exec('UPDATE seasons SET engine = 9, scorer_version = 5')).not.toThrow();
    expect(() => database.exec('UPDATE seasons SET engine = 8, scorer_version = 4')).not.toThrow();
    expect(() => database.exec('UPDATE seasons SET engine = 6, scorer_version = 3')).not.toThrow();
  } finally {
    database.close();
  }
});

it('adds upload metadata to worlds initialized before the artwork catalog included it', () => {
  using database = new DatabaseSync(':memory:');
  const migration = migrations.findIndex(
    (step) => typeof step === 'function' && step.name === 'addArtworkMetadata',
  );
  applyMigrations(database, migrations.slice(0, migration));
  database.exec(`
    INSERT INTO artwork(id,kind,svg,bytes,name,colors) VALUES('existing','logo','<svg/>',6,'old.svg','[]');
    ALTER TABLE artwork DROP COLUMN name;
    ALTER TABLE artwork DROP COLUMN colors;
  `);
  applyMigrations(database, migrations.slice(0, migration + 1));
  expect(database.prepare('SELECT id, name, colors FROM artwork').get()).toEqual({
    id: 'existing',
    name: 'Artwork.svg',
    colors: '[]',
  });
});

it('gives seasons published before branding snapshots neutral artwork without changing their draft palette', () => {
  using database = legacyWorld(true);
  database.exec(`
    ALTER TABLE playback_settings DROP COLUMN warmup_ms;
    ALTER TABLE playback_settings DROP COLUMN wrapup_ms;
    ALTER TABLE league_game_runs DROP COLUMN stage;
    ALTER TABLE league_game_runs DROP COLUMN stage_until;
    DROP TABLE season_managers;
    DROP TABLE club_managers;
    ALTER TABLE league_game_results DROP COLUMN manager_moves;
    DROP TABLE season_club_branding;
    DROP TABLE season_league_branding;
    UPDATE teams SET primary_color='#235678' WHERE id='north-1';
    DROP TABLE league_playback_settings;
    ALTER TABLE teams DROP COLUMN cap_style;
    ALTER TABLE teams DROP COLUMN jersey_style;
    ALTER TABLE leagues DROP COLUMN color;
    DROP TABLE scouting_evaluations;
    DROP TABLE notable_plays;
    DROP TABLE notable_game_tracking;
    PRAGMA user_version=${migrations.indexOf(seasonBrandingSchema)};
  `);
  applyMigrations(database);
  expect(readSeason(database)?.logoId).toBeNull();
  expect(readSeasonClubBranding(database, 'continental-1', 'north-1')).toMatchObject({
    logoId: null,
    primaryColor: neutralUniform.primary,
    secondaryColor: neutralUniform.secondary,
  });
  expect(
    database.prepare("SELECT primary_color AS color FROM teams WHERE id='north-1'").get()?.color,
  ).toBe('#235678');
});

it('repairs manager credits missing from an already upgraded dev world', () => {
  using database = legacyWorld();
  database.exec('ALTER TABLE league_game_results DROP COLUMN manager_moves');
  database.exec(
    `PRAGMA user_version=${migrations.findIndex((step) => typeof step === 'function' && step.name === 'repairManagerCredits')}`,
  );
  applyMigrations(database);
  applyMigrations(database);
  expect(
    database
      .prepare('PRAGMA table_info(league_game_results)')
      .all()
      .map(({ name }) => name),
  ).toContain('manager_moves');
});

function legacyWorld(seed = false) {
  const db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, 4));
  if (seed) seedLegacyLeague(db, 2000);
  const worldMigration = migrations.findIndex(
    (step) => typeof step === 'function' && step.name === 'migrateWorldPlayers',
  );
  applyMigrations(db, migrations.slice(0, worldMigration));
  return db;
}

it('upgrades existing worlds with durable scouting and trade recovery tables', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(migrateLeagueRerollClock)));
  db.exec("INSERT INTO players(id,role,player) VALUES('existing','batter','{}')");
  applyMigrations(db);
  applyMigrations(db);
  expect(db.prepare("SELECT id FROM players WHERE id='existing'").get()?.id).toBe('existing');
  for (const table of ['scouting_jobs', 'trade_round_unavailable']) {
    expect(
      db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table),
    ).toBeDefined();
  }
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it.each([false, true])('upgrades league re-roll clocks when already present is %s', (present) => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(migrateLeagueRerollClock)));
  if (present)
    db.exec('ALTER TABLE league_rerolls ADD COLUMN replay_clock INTEGER NOT NULL DEFAULT 0');
  db.exec(`INSERT INTO league_rerolls(id,league_ids,targets,seed,state,error,created_at)
    VALUES('reroll','["league"]','[]',1,'failed','interrupted',12345)`);
  if (present) db.exec('UPDATE league_rerolls SET replay_clock=67890');
  applyMigrations(db);
  applyMigrations(db);
  expect(
    db.prepare("SELECT state,error,replay_clock FROM league_rerolls WHERE id='reroll'").get(),
  ).toEqual({
    state: 'failed',
    error: 'interrupted',
    replay_clock: present ? 67890 : 12345,
  });
});
