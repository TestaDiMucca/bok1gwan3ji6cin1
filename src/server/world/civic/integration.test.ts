import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { expandCityBusinessSectors } from '#server/infrastructure/storage/schema/city-economy-schema';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { initializeWorldCities } from '#server/world/cities/seeding';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { openInstallation } from '#server/world/lifecycle/installation';
import { addCatalogWorld } from '#server/world/lifecycle/catalog';
import { readRailMap } from '#server/world/rail/repository';
import { buildApp } from '#server/app';
import { onLand } from '#helpers/world-map';
import { saveEnrichedCity } from '#server/world/cities/editor';
import { readCities } from '#server/world/cities/repository';
import { afterDays, civicDay } from './calendar.ts';
import { readCivicFigures, readCivicVisits, saveCivicFigure } from './repository.ts';

it('migrates a world and advances civic visits once through the writer', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'civic-world-'));
  try {
    const db = new DatabaseSync(join(directory, 'world.sqlite'));
    applyMigrations(db, migrations.slice(0, migrations.indexOf(expandCityBusinessSectors) + 1));
    initializeWorldCities(db, 18);
    const before = db.prepare('SELECT id,name,x,y FROM world_cities ORDER BY id').all();
    db.close();

    const install = openInstallation(directory);
    try {
      const { database } = install.worlds[0];
      const figures = readCivicFigures(database);
      expect(figures.length).toBeGreaterThan(1);
      expect(database.prepare('SELECT id,name,x,y FROM world_cities ORDER BY id').all()).toEqual(
        before,
      );
      expect(new Set(figures.map(({ gender }) => gender))).toEqual(new Set(['F', 'M']));
      const legacy = figures.find(({ gender }) => gender === 'F')!;
      const oldPortrait = {
        ...legacy.portrait,
        hair: '21',
        eyes: 'legacy-unavailable',
        outfitAccessory: undefined,
      };
      database
        .prepare('UPDATE civic_figures SET portrait=? WHERE id=?')
        .run(JSON.stringify(oldPortrait), legacy.id);
      const compatible = readCivicFigures(database).find(({ id }) => id === legacy.id)!;
      expect(compatible.portrait).toMatchObject({
        hair: '1',
        eyes: '1',
        skinTone: legacy.portrait.skinTone,
        outfitAccessory: 'none',
      });
      expect(
        database.prepare('SELECT portrait FROM civic_figures WHERE id=?').get(legacy.id)?.portrait,
      ).toBe(JSON.stringify(oldPortrait));
      const figure = figures.find(({ gender }) => gender === 'M')!;
      const destination = before.find(({ id }) => id !== figure.hometown.id)!;
      const city = readCities(database).find(({ id }) => id === destination.id)!;
      const movedX = [city.x + 1, city.x - 1].find((x) => onLand(x, city.y))!;
      const oldStation = readRailMap(database).stations.find(({ cityId }) => cityId === city.id);
      saveEnrichedCity(database, city.id, {
        ...city,
        x: movedX,
        scene: [{ id: city.scene[0].id, weight: 1 }],
      });
      const newStation = readRailMap(database).stations.find(({ cityId }) => cityId === city.id);
      expect(newStation?.position).toEqual([movedX, city.y]);
      expect(newStation?.position).not.toEqual(oldStation?.position);
      const update = {
        ...figure,
        name: 'Civic editor name',
        hometownId: figure.hometown.id,
        interests: [city.scene[0].id],
        portrait: { ...figure.portrait, hair: 'combover', cap: '2', outfitAccessory: 'lapel-pin' },
      };
      expect(() =>
        saveCivicFigure(database, figure.id, {
          ...update,
          portrait: { ...update.portrait, outfitAccessory: '../hats/fedora' },
        }),
      ).toThrow('Choose a valid outfit accessory.');
      const saved = saveCivicFigure(database, figure.id, update);
      expect(saved.portrait.outfitAccessory).toBe('lapel-pin');
      expect(saved.portrait).toMatchObject({ hair: 'combover', cap: '2' });
      expect(() => saveCivicFigure(database, figure.id, update)).toThrow('changed');
      const other = install.open(addCatalogWorld(install.catalog, 'Other world', 0));
      expect(readCivicFigures(other.database).find(({ id }) => id === figure.id)?.name).not.toBe(
        saved.name,
      );

      const writer = createWriteQueue(join(directory, 'world.sqlite'));
      try {
        const now = Date.UTC(new Date().getUTCFullYear() + 1, 6, 10, 12);
        const away = { cityEconomy: { now } };
        await writer.write([away]);
        const history = readCivicVisits(database, figure.id, 1).visits;
        expect(history).toHaveLength(2);
        expect(history[0].city.id).not.toBe(figure.hometown.id);
        expect(history[0].arrival).toBe(civicDay(now));
        const awayCity = readCities(database).find(({ id }) => id === history[0].city.id)!;
        expect(awayCity.scene.some(({ id }) => id === saved.interests[0])).toBe(true);
        await writer.write([away]);
        expect(readCivicVisits(database, figure.id, 1).visits).toEqual(history);
        await writer.write([{ cityEconomy: { now: now + 7 * 86_400_000 } }]);
        expect(readCivicVisits(database, figure.id, 1).visits[0]).toMatchObject({
          city: figure.hometown,
          arrival: afterDays(civicDay(now), 7),
          departure: null,
        });
        const home = readCities(database).find(({ id }) => id !== figure.hometown.id)!;
        const profile = readCivicFigures(database).find(({ id }) => id === figure.id)!;
        const edited = saveCivicFigure(database, figure.id, {
          ...profile,
          hometownId: home.id,
          interests: [],
        });
        expect(edited.currentCity).toEqual(figure.hometown);
        await writer.write([{ cityEconomy: { now: now + 14 * 86_400_000 } }]);
        expect(readCivicVisits(database, figure.id, 1).visits[0].city.id).toBe(home.id);
        await writer.write([{ cityEconomy: { now: now + 21 * 86_400_000 } }]);
        expect(readCivicVisits(database, figure.id, 1).visits).toHaveLength(4);
        expect(readCivicFigures(database).find(({ id }) => id === figure.id)?.name).toBe(
          saved.name,
        );
      } finally {
        await writer.close();
      }
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      install.close();
    }

    const reopened = openInstallation(directory);
    try {
      expect(
        readCivicFigures(reopened.worlds[0].database).some(
          ({ name }) => name === 'Civic editor name',
        ),
      ).toBe(true);
      const database = reopened.worlds[0].database;
      database.prepare('UPDATE world_settings SET map_data=?').run(
        JSON.stringify({
          land: [
            [
              [5, 5],
              [15, 5],
              [15, 15],
              [5, 15],
            ],
          ],
          svg: '',
        }),
      );
      const refreshed = readRailMap(database);
      expect(refreshed.lines).toHaveLength(0);
      expect(refreshed.stations.some(({ gap }) => gap === 'off-land')).toBe(true);
      expect(database.prepare('SELECT 1 FROM world_rail').get()).toBeDefined();
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('serves civic cards and saved rail routes with world-scoped access', async () => {
  const app = buildApp();
  try {
    const world = (await app.inject('/api/world')).json();
    const rail = (await app.inject('/api/world/rail')).json() as ReturnType<typeof readRailMap>;
    expect(rail.lines.length).toBeGreaterThan(0);
    expect(rail.lines.every(({ stops }) => stops.every((id) => id in rail.names))).toBe(true);
    const results = await Promise.all(
      world.cities.map(({ id }: { id: string }) => app.inject('/api/cities/' + id)),
    );
    const figures = results.flatMap((response) => response.json().civicFigures);
    expect(figures.length).toBeGreaterThan(0);
    expect(figures[0]).toMatchObject({ name: expect.any(String), portrait: expect.any(Object) });
    expect(['low', 'medium', 'high']).toContain(figures[0].influenceLevel);
    expect(figures[0]).not.toHaveProperty('influence');
    expect(figures[0]).not.toHaveProperty('revision');
    const map = (await app.inject('/api/world/civic')).json();
    expect(map).toHaveLength(figures.length);
    expect(map[0]).not.toHaveProperty('influence');
    expect(map[0]).not.toHaveProperty('favorites');
    expect((await app.inject('/api/manage/world/civic')).statusCode).toBe(401);
  } finally {
    await app.close();
  }
});
