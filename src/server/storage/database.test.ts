import { neutralUniform } from '#data/portraits/catalog';
import { readSeason, initializeLeague } from '#server/league/repository';
import { readSeasonClubBranding } from '#server/league/history/season-branding';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { seedLegacyLeague } from './legacy-league-fixture.ts';
import { readSlate } from '#server/league/scheduling/schedule-repository';
import { applyMigrations, openLeagueDatabase } from './database.ts';
import { migrations } from './migrations.ts';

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
    expect(() => database.exec('UPDATE seasons SET engine = 8')).toThrow();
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
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 81, preset: 'short' });
  database.exec(`
    DROP TABLE season_club_branding;
    DROP TABLE season_league_branding;
    UPDATE teams SET primary_color='#235678' WHERE id='north-1';
    DROP TABLE league_playback_settings;
    ALTER TABLE teams DROP COLUMN cap_style;
    ALTER TABLE teams DROP COLUMN jersey_style;
    PRAGMA user_version=${migrations.length - 3};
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
