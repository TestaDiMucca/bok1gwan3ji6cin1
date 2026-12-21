import {
  addFixtureParkColumns,
  removeFixtureParkColumns,
} from '#server/infrastructure/storage/fixtures/legacy-park-columns';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { applyMigrations, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { expandCityBusinessSectors } from '#server/infrastructure/storage/schema/city-economy-schema';
import { migrations } from '#server/infrastructure/storage/migrations';
import { initializeWorldCities } from '#server/world/cities/seeding';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { createHostPlayback } from '#server/baseball/league/running/host-playback';
import { initializeCityEconomy, economyYear, readBusinesses, saveBusiness } from './businesses.ts';
import { initializeStandaloneLeagues } from '#server/baseball/league/repository';
import { freezeClubSeasonFunding } from '#server/baseball/offseason/finance/funding';
import { saveSponsorshipOverride, readSponsorships } from './sponsorships.ts';

it('expands the old sector constraint without losing business history or deals', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(expandCityBusinessSectors)));
  initializeWorldCities(db, 71);
  addFixtureParkColumns(db);
  initializeStandaloneLeagues(db, { seed: 71, preset: 'short' });
  const cityId = String(db.prepare("SELECT city_id FROM teams WHERE id='north-1'").get()!.city_id);
  const shop = saveBusiness(
    db,
    undefined,
    { name: 'Old shop', sector: 'books', size: 'large', cityId },
    Date.now(),
  );
  db.prepare('INSERT INTO city_economy_state VALUES(1,71,?)').run(economyYear(Date.now()));
  saveSponsorshipOverride(
    db,
    'north-1',
    { ordinal: 2, businessId: shop.id, amount: 8 },
    Date.now(),
  );
  freezeClubSeasonFunding(db, 'north-1', 2);
  const deals = readSponsorships(db, 'north-1', 2);
  const history = db.prepare('SELECT * FROM city_business_history').all();
  expect(() =>
    saveBusiness(
      db,
      undefined,
      { name: 'Service', sector: 'services', size: 'small', cityId },
      Date.now(),
    ),
  ).toThrow();
  removeFixtureParkColumns(db);
  applyMigrations(db);
  expect(readSponsorships(db, 'north-1', 2)).toEqual(deals);
  expect(db.prepare('SELECT * FROM city_business_history').all()).toEqual(history);
  expect(
    saveBusiness(
      db,
      undefined,
      { name: 'Service', sector: 'services', size: 'small', cityId },
      Date.now(),
    ).sector,
  ).toBe('services');
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('upgrades existing cities and preserves business edits on restart', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(expandCityBusinessSectors)));
  initializeWorldCities(db, 18);
  const cities = db.prepare('SELECT id,name FROM world_cities ORDER BY id').all();
  applyMigrations(db);
  initializeCityEconomy(db, 18, Date.now());
  const business = readBusinesses(db)[0]!;
  saveBusiness(
    db,
    business.id,
    { name: 'Preserved shop', revision: business.revision },
    Date.now(),
  );
  initializeCityEconomy(db, 99, Date.now());
  expect(db.prepare('SELECT id,name FROM world_cities ORDER BY id').all()).toEqual(cities);
  expect(readBusinesses(db).find((item) => item.id === business.id)?.name).toBe('Preserved shop');
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('keeps identical city and business IDs independent across worlds', () => {
  using first = openLeagueDatabase();
  using second = openLeagueDatabase();
  for (const db of [first, second]) {
    initializeWorldCities(db, 18);
    initializeCityEconomy(db, 18, Date.now());
  }
  const business = readBusinesses(first)[0]!;
  saveBusiness(
    first,
    business.id,
    { name: 'Changed in one world', revision: business.revision },
    Date.now(),
  );
  expect(readBusinesses(second).find((item) => item.id === business.id)?.name).toBe(business.name);
});

it('processes the year once through the world writer', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'city-economy-writer-'));
  const db = openLeagueDatabase(directory);
  const now = Date.now();
  initializeWorldCities(db, 71);
  initializeCityEconomy(db, 71, now);
  const queue = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    const year = economyYear(now) + 1;
    const operation = { cityEconomy: { now: Date.UTC(year, 6, 1) } };
    await queue.write([operation]);
    const history = db.prepare('SELECT count(*) AS count FROM city_business_history').get();
    await queue.write([operation]);
    expect(db.prepare('SELECT count(*) AS count FROM city_business_history').get()).toEqual(
      history,
    );
    expect(db.prepare('SELECT last_year FROM city_economy_state').get()?.last_year).toBe(year);
  } finally {
    await queue.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('waits until world playback resumes to process a skipped year', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'city-economy-pause-'));
  const db = openLeagueDatabase(directory);
  let now = Date.now();
  const year = economyYear(now);
  initializeWorldCities(db, 71);
  initializeCityEconomy(db, 71, now);
  const host = createHostPlayback(
    db,
    directory,
    { pitchMs: 1, slatePauseMs: 1, now: () => now },
    1,
    () => {},
  );
  try {
    await host.scrubReady;
    const pausedAt = await host.pauseWorld();
    now = Date.UTC(year + 2, 6, 1);
    expect(db.prepare('SELECT last_year FROM city_economy_state').get()?.last_year).toBe(year);
    await host.resumeWorld(pausedAt);
    await expect
      .poll(() => db.prepare('SELECT last_year FROM city_economy_state').get()?.last_year, {
        timeout: 5000,
      })
      .toBe(year + 2);
    expect(
      db.prepare('SELECT skipped_from FROM city_economy_years WHERE year=?').get(year + 2)
        ?.skipped_from,
    ).toBe(year + 1);
  } finally {
    await host.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
