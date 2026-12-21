import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { populationTier } from '#data/generation/city-regions';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { initializeWorldCities } from '#server/world/cities/seeding';
import { readCities } from '#server/world/cities/repository';
import { generateCityPopulation } from './population.ts';

it('generates varied, repeatable populations inside each selected tier', () => {
  for (const tier of ['topLevel', 'lowerLevel', 'moonLevel', 'hometownOnly'] as const) {
    const populations = Array.from({ length: 20 }, (_, index) =>
      generateCityPopulation(tier, 42, `city-${index}`),
    );
    expect(new Set(populations).size).toBeGreaterThan(1);
    expect(populations.every((population) => populationTier(population) === tier)).toBe(true);
    expect(generateCityPopulation(tier, 42, 'city-0')).toBe(populations[0]);
  }
});

it('adjusts existing city populations once while preserving their tiers', () => {
  using db = new DatabaseSync(':memory:');
  const index = migrations.findIndex(
    (step) => typeof step === 'function' && step.name === 'varyExistingCityPopulations',
  );
  applyMigrations(db, migrations.slice(0, index));
  initializeWorldCities(db, 17);
  const cities = readCities(db);
  const old = new Map(cities.map((city) => [city.id, city]));
  applyMigrations(db);
  const updated = readCities(db);
  expect(updated.some((city) => city.population !== old.get(city.id)!.population)).toBe(true);
  for (const city of updated) {
    const before = old.get(city.id)!;
    expect(city.tier).toBe(before.tier);
    expect(city.population).toBeGreaterThanOrEqual(Math.floor(before.population * 0.85));
    expect(city.population).toBeLessThanOrEqual(Math.ceil(before.population * 1.15));
  }
  applyMigrations(db);
  expect(readCities(db)).toEqual(updated);
});
