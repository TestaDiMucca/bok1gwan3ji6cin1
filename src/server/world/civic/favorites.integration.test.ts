import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import { initializeWorldCities } from '#server/world/cities/seeding';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { civicProfileSchema } from '#server/infrastructure/storage/schema/civic-profile-schema';
import { initializeLeague } from '#server/baseball/league/repository';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { openInstallation } from '#server/world/lifecycle/installation';
import { readCivicFigures, readCivicMap } from './repository.ts';

it('adds influence to existing civic figures without changing their visits', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(civicProfileSchema)));
  initializeWorldCities(db, 18);
  const city = String(db.prepare('SELECT id FROM world_cities ORDER BY id LIMIT 1').get()?.id);
  db.prepare(
    `INSERT INTO civic_figures(id,name,gender,hometown_id,interests,portrait,next_day)
     VALUES('old-visitor','Existing visitor','F',?,'[]','{}','2026-01-08')`,
  ).run(city);
  db.prepare(
    `INSERT INTO civic_visits(figure_id,arrival,city_id) VALUES('old-visitor','2026-01-01',?)`,
  ).run(city);
  applyMigrations(db);
  const [figure] = readCivicFigures(db);
  expect(figure).toMatchObject({ id: 'old-visitor', name: 'Existing visitor', favorites: [] });
  expect(figure.influence).toBeGreaterThanOrEqual(1);
  expect(figure.influence).toBeLessThanOrEqual(100);
  applyMigrations(db);
  expect(readCivicFigures(db)).toEqual([figure]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('fills favorites when reports are ready and refreshes them once at season completion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'civic-favorites-'));
  const install = openInstallation(directory);
  try {
    const { database: db } = install.worlds[0];
    initializeLeague(db, { seed: 2000, preset: 'short' });
    const initial = readCivicFigures(db);
    expect(initial.length).toBeGreaterThan(0);
    expect(initial.every(({ favorites }) => favorites.length === 0)).toBe(true);
    expect(readCivicMap(db).map(({ id }) => id)).toEqual(
      [...initial]
        .sort((a, b) => b.influence - a.influence || a.id.localeCompare(b.id))
        .map(({ id }) => id),
    );
    const players = db
      .prepare('SELECT id FROM players WHERE public_known=1 AND retired=0 ORDER BY id LIMIT 9')
      .all()
      .map(({ id }) => String(id));
    expect(players).toHaveLength(9);
    const report = db.prepare(`
      INSERT INTO scouting_evaluations
        (season_id,league_id,player_id,grade,games,model_version,public_report,private_evaluation)
      VALUES ('continental-1','continental',?,'A',30,'fixture',?,'{}')
      ON CONFLICT(season_id,player_id) DO UPDATE SET public_report=excluded.public_report
    `);
    const writeReport = (index: number, status: string, percentile: number) =>
      report.run(players[index], JSON.stringify({ total: { status, percentile } }));
    writeReport(0, 'ready', 100);
    writeReport(1, 'ready', 90);
    writeReport(2, 'ready', 74);
    writeReport(3, 'insufficient', 99);
    db.prepare(
      `INSERT INTO players(id,role,player,public_known)
       VALUES('civic-hidden-player','batter','{"name":"Hidden player"}',0)`,
    ).run();
    report.run(
      'civic-hidden-player',
      JSON.stringify({ total: { status: 'ready', percentile: 97 } }),
    );
    install.close();

    const reopened = openInstallation(directory);
    try {
      const { database } = reopened.worlds[0];
      const favorites = () =>
        readCivicFigures(database).map(({ favorites }) => favorites.map(({ id }) => id));
      const first = favorites();
      expect(first).toHaveLength(initial.length);
      for (const list of first) expect([...list].sort()).toEqual(players.slice(0, 2).sort());
      expect(readCivicFigures(database).map(({ influence }) => influence)).toEqual(
        initial.map(({ influence }) => influence),
      );
      const saved = database.prepare(`
        UPDATE scouting_evaluations SET public_report=? WHERE season_id='continental-1' AND player_id=?
      `);
      for (const id of players.slice(0, 2))
        saved.run(JSON.stringify({ total: { status: 'ready', percentile: 50 } }), id);
      const addReport = database.prepare(`
        INSERT INTO scouting_evaluations
        (season_id,league_id,player_id,grade,games,model_version,public_report,private_evaluation)
        VALUES ('continental-1','continental',?,'A',30,'fixture',?,'{}')
      `);
      const replacement = players.slice(5);
      for (const id of replacement)
        addReport.run(id, JSON.stringify({ total: { status: 'ready', percentile: 95 } }));
      const writer = createWriteQueue(join(directory, 'world.sqlite'));
      try {
        const complete = { contractSeasonId: 'continental-1', now: 1234 };
        await writer.write([complete]);
        expect(favorites()).toEqual(first);
        await writer.write([
          {
            sql: `INSERT INTO season_playoffs(season_id,seeds,champion_team_id)
                 SELECT 'continental-1','[]',team_id FROM season_clubs WHERE season_id='continental-1' LIMIT 1`,
            values: [],
          },
          complete,
        ]);
        const refreshed = favorites();
        for (const list of refreshed) {
          expect(list.length).toBeGreaterThanOrEqual(2);
          expect(list.length).toBeLessThanOrEqual(4);
          expect(new Set(list).size).toBe(list.length);
          expect(list.every((id) => replacement.includes(id))).toBe(true);
        }
        for (const id of replacement)
          saved.run(JSON.stringify({ total: { status: 'ready', percentile: 50 } }), id);
        for (const id of players.slice(0, 2))
          saved.run(JSON.stringify({ total: { status: 'ready', percentile: 90 } }), id);
        await writer.write([complete]);
        expect(favorites()).toEqual(refreshed);
      } finally {
        await writer.close();
      }
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      reopened.close();
    }
    const app = buildApp({ dataDirectory: directory });
    try {
      const city = encodeURIComponent(initial[0].currentCity.id);
      const response = await app.inject(`/api/cities/${city}`);
      expect(response.statusCode).toBe(200);
      const card = response
        .json()
        .civicFigures.find(({ id }: { id: string }) => id === initial[0].id);
      expect(card.favorites).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: expect.any(String), name: expect.any(String) }),
        ]),
      );
      expect(card).not.toHaveProperty('influence');
    } finally {
      await app.close();
    }
  } finally {
    install.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
