import { DatabaseSync } from 'node:sqlite';
import { seedLegacyLeague } from '#server/infrastructure/storage/legacy-league-fixture';
import { migrations } from '#server/infrastructure/storage/migrations';
import { expect, it } from 'vitest';
import { applyMigrations, openLeagueDatabase } from '#server/infrastructure/storage/database';
import {
  initializeInterleague,
  initializeLeague,
  initializeStandaloneLeagues,
  readLeague,
} from './repository.ts';

it('adds reserves to a previous save without changing its original roster or schedule', () => {
  const database = new DatabaseSync(':memory:');
  try {
    applyMigrations(database, migrations.slice(0, 2));
    seedLegacyLeague(database, 3300);
    const active = database
      .prepare('SELECT id,team_id,role,slot,player FROM roster_players ORDER BY id')
      .all();
    const schedule = database.prepare('SELECT * FROM scheduled_games ORDER BY id').all();
    applyMigrations(database);
    applyMigrations(database);
    expect(database.prepare('SELECT count(*) AS count FROM club_roster').get()?.count).toBe(250);
    expect(
      database
        .prepare(
          "SELECT id,team_id,role,slot,player FROM club_roster WHERE (role = 'batter' AND slot <= 9) OR (role = 'pitcher' AND slot <= 5) ORDER BY id",
        )
        .all()
        .map((row) => {
          const profile = JSON.parse(String(row.player));
          delete profile.birthplace;
          delete profile.hometown;
          return { ...row, player: JSON.stringify(profile) };
        }),
    ).toEqual(active);
    expect(database.prepare('SELECT * FROM scheduled_games ORDER BY id').all()).toEqual(
      schedule.map((game) => ({
        ...game,
        phase: 'regular',
        playoff_series: null,
        playoff_game: null,
        scheduled_at: null,
        home_time_zone: null,
        away_season_id: null,
        away_slot: null,
      })),
    );
  } finally {
    database.close();
  }
});

it('publishes the roster and schedule together and can retry a failed setup', () => {
  const database = openLeagueDatabase();
  const options = { seed: 2000, preset: 'short' } as const;
  try {
    database.exec(`
      CREATE TRIGGER fail_schedule BEFORE INSERT ON scheduled_games
      WHEN NEW.slate = 2 BEGIN SELECT RAISE(ABORT, 'fixture insert failed'); END;
    `);
    expect(() => initializeLeague(database, options)).toThrow('fixture insert failed');
    expect(readLeague(database)).toBeNull();
    expect(database.prepare('SELECT count(*) AS count FROM club_roster').get()?.count).toBe(0);
    expect(database.prepare('SELECT count(*) AS count FROM scheduled_games').get()?.count).toBe(0);

    database.exec('DROP TRIGGER fail_schedule');
    expect(initializeLeague(database, options).created).toBe(true);
    expect(readLeague(database)?.upcoming).toMatchObject({ number: 1, totalSlates: 6 });
    expect(database.prepare('SELECT count(*) AS count FROM scheduled_games').get()?.count).toBe(30);
    expect(
      database.prepare('SELECT count(DISTINCT jersey_style) AS count FROM teams').get()?.count,
    ).toBeGreaterThan(1);
  } finally {
    database.close();
  }
});

it('provisions two standalone presets and retains a previously opened Continental season', () => {
  const database = openLeagueDatabase();
  try {
    initializeLeague(database, { seed: 81, preset: 'short' });
    const results = initializeStandaloneLeagues(database, { seed: 2000, preset: 'short' });
    expect(results.map(({ created, seed }) => [created, seed])).toEqual([
      [false, 81],
      [true, 2000],
    ]);
    const continental = readLeague(database);
    const coastal = readLeague(database, 'coastal');
    expect(continental?.divisions.map(({ teams }) => teams.length)).toEqual([5, 5]);
    expect(coastal?.divisions.map(({ teams }) => teams.length)).toEqual([6, 6]);
    expect(continental?.season.rules.regularSeasonAutomaticRunner).toBe(true);
    expect(coastal?.season.rules.regularSeasonAutomaticRunner).toBe(false);
    expect(
      initializeStandaloneLeagues(database, { seed: 4000, preset: 'short' }).every(
        ({ created }) => !created,
      ),
    ).toBe(true);
  } finally {
    database.close();
  }
});

it('returns the previous game day and its interleague companion', () => {
  using database = openLeagueDatabase();
  initializeInterleague(database, { seed: 2000, preset: 'full' });

  const first = readLeague(database, 'continental')!;
  expect(first.previous).toBeUndefined();
  expect(first.season.interleagueCompanions).toEqual([
    { id: 'coastal', name: 'Coastal Baseball League' },
  ]);

  database
    .prepare(
      'INSERT INTO league_clock(season_id,slate,resume_at) VALUES (?,2,0) ON CONFLICT(season_id) DO UPDATE SET slate=2',
    )
    .run(first.season.id);
  expect(readLeague(database, 'continental')?.previous).toMatchObject({
    number: 1,
    totalSlates: first.upcoming?.totalSlates,
  });
});
