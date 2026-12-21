import { populationTier } from '#data/generation/city-regions';
import { cityEconomyPolicy } from '#data/city-economy/policy';
import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeWorldCities } from '#server/world/cities/seeding';
import { initializeStandaloneLeagues } from '#server/baseball/league/repository';
import {
  freezeClubSeasonFunding,
  readClubSeasonAllocation,
} from '#server/baseball/offseason/finance/funding';
import { cityLightAt } from '#data/city-economy/lighting';
import {
  initializeCityEconomy,
  economyYear,
  readBusinesses,
  readPublicBusinesses,
  regenerateCityBusinesses,
  removeCityBusinesses,
  saveBusiness,
} from './businesses.ts';
import { processCityEconomyYear } from './annual.ts';
import { readSponsorships, saveSponsorshipOverride } from './sponsorships.ts';

it('regenerates a city without removing its frozen sponsorships or other cities', () => {
  using db = openLeagueDatabase();
  const now = Date.now();
  initializeWorldCities(db, 71);
  initializeCityEconomy(db, 71, now);
  initializeStandaloneLeagues(db, { seed: 71, preset: 'short' });
  const city = String(db.prepare("SELECT city_id FROM teams WHERE id='north-1'").get()!.city_id);
  const shop = saveBusiness(
    db,
    undefined,
    {
      name: 'Michele’s Grocery',
      sector: 'grocer',
      size: 'large',
      cityId: city,
    },
    now,
  );
  saveSponsorshipOverride(db, 'north-1', { ordinal: 2, businessId: shop.id, amount: 8 }, now);
  const allocation = freezeClubSeasonFunding(db, 'north-1', 2, [], now);
  expect(readPublicBusinesses(db, city).find((item) => item.id === shop.id)?.sponsors).toEqual([
    { id: 'north-1', name: expect.any(String) },
  ]);
  const other = readBusinesses(db).find((item) => item.cityId !== city)!;
  const result = regenerateCityBusinesses(db, city, now);
  expect(result.count).toBeGreaterThan(0);
  expect(readPublicBusinesses(db, city).slice(0, 5)).toHaveLength(Math.min(5, result.count));
  expect(readBusinesses(db, city).find((item) => item.id === shop.id)?.status).toBe('closed');
  expect(readBusinesses(db).find((item) => item.id === other.id)).toEqual(other);
  expect(freezeClubSeasonFunding(db, 'north-1', 2, [], now)).toEqual(allocation);
  expect(readSponsorships(db, 'north-1', 2)[0]?.businessId).toBe(shop.id);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('generates large industrial employers in metropolises and varied business names', () => {
  using db = openLeagueDatabase();
  initializeWorldCities(db, 71);
  initializeCityEconomy(db, 71, Date.now());
  const city = db.prepare('SELECT id FROM world_cities ORDER BY population DESC LIMIT 1').get()!;
  const businesses = readBusinesses(db, String(city.id));
  for (const sector of ['manufacturing', 'logistics', 'energy'])
    expect(businesses).toContainEqual(expect.objectContaining({ sector, size: 'large' }));
  expect(new Set(businesses.map((business) => business.name)).size).toBe(businesses.length);
  const names = readBusinesses(db).map(({ name }) => name);
  expect(names.some((name) => /[’]s | by /.test(name))).toBe(true);
  expect(names.some((name) => / & /.test(name))).toBe(true);
  expect(names.some((name) => / on | Collective$/.test(name))).toBe(true);
});

it('seeds businesses once and processes only the latest elapsed year', () => {
  using db = openLeagueDatabase();
  const now = Date.now();
  initializeWorldCities(db, 71);
  initializeCityEconomy(db, 71, now);
  const initial = readBusinesses(db);
  expect(initial.length).toBeGreaterThan(100);
  const edited = saveBusiness(
    db,
    initial[0]!.id,
    { name: 'Edited shop', revision: initial[0]!.revision },
    now,
  );
  initializeCityEconomy(db, 99, now);
  expect(readBusinesses(db).find((item) => item.id === edited.id)?.name).toBe('Edited shop');
  const year = economyYear(now);
  const later = Date.UTC(year + 3, 6, 1);
  inTransaction(db, () => processCityEconomyYear(db, later));
  const changes = db.prepare('SELECT * FROM city_business_history ORDER BY id').all();
  expect(changes.length).toBeGreaterThan(initial.length + 1);
  expect(db.prepare('SELECT * FROM city_economy_years').all()).toEqual([
    { year: year + 3, skipped_from: year + 1 },
  ]);
  inTransaction(db, () => processCityEconomyYear(db, later));
  expect(db.prepare('SELECT * FROM city_business_history ORDER BY id').all()).toEqual(changes);
  expect(() => saveBusiness(db, edited.id, { ...edited, revision: -1 }, later)).toThrow();
});

it('shares annual business budgets and freezes deals with automatic funding', () => {
  using db = openLeagueDatabase();
  const now = Date.now();
  initializeWorldCities(db, 71);
  initializeCityEconomy(db, 71, now);
  initializeStandaloneLeagues(db, { seed: 71, preset: 'short' });
  const city = String(db.prepare("SELECT city_id FROM teams WHERE id='north-1'").get()!.city_id);
  const other = String(
    db
      .prepare(
        `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    WHERE d.league_id<>(SELECT d2.league_id FROM teams t2 JOIN divisions d2 ON d2.id=t2.division_id WHERE t2.id='north-1')
    ORDER BY t.id LIMIT 1`,
      )
      .get()!.id,
  );
  db.prepare('UPDATE teams SET city_id=? WHERE id=?').run(city, other);
  const shop = saveBusiness(
    db,
    undefined,
    { name: 'Small sponsor', sector: 'books', size: 'small', cityId: city },
    now,
  );
  saveSponsorshipOverride(db, 'north-1', { ordinal: 2, businessId: shop.id, amount: 8 }, now);
  saveSponsorshipOverride(db, other, { ordinal: 2, businessId: shop.id, amount: 8 }, now);
  const allocation = freezeClubSeasonFunding(db, 'north-1', 2, [], now)!;
  expect(allocation.sponsorshipBonus).toBe(8);
  expect(readSponsorships(db, 'north-1', 2)).toMatchObject([
    { businessId: shop.id, amount: 8, source: 'manual' },
  ]);
  expect(() => freezeClubSeasonFunding(db, other, 2, [], now)).toThrow('no longer fits');
  expect(readClubSeasonAllocation(db, other, 2)).toBeUndefined();
  expect(readSponsorships(db, other, 2)).toEqual([]);
  const resized = saveBusiness(db, shop.id, { size: 'large', revision: shop.revision }, now);
  expect(() => freezeClubSeasonFunding(db, other, 2, [], now)).toThrow('no longer fits');
  expect(
    db.prepare('SELECT amount FROM business_annual_budgets WHERE business_id=?').get(shop.id)
      ?.amount,
  ).toBe(10);
  saveBusiness(db, shop.id, { status: 'closed', revision: resized.revision }, now);
  expect(freezeClubSeasonFunding(db, 'north-1', 2, [], now)).toEqual(allocation);
  expect(() =>
    saveSponsorshipOverride(db, 'north-1', { ordinal: 2, businessId: null, amount: 0 }, now),
  ).toThrow();
  db.prepare("UPDATE club_budgets SET funding_mode='manual' WHERE team_id='north-3'").run();
  expect(freezeClubSeasonFunding(db, 'north-3', 2, [], now)?.sponsorshipBonus).toBe(0);
  expect(readSponsorships(db, 'north-3', 2)).toEqual([]);
});

it('uses the host hour bands for lighting', () => {
  expect([0, 4, 5, 7, 8, 16, 17, 19, 20, 23].map(cityLightAt)).toEqual([
    'night',
    'night',
    'sunrise',
    'sunrise',
    'daylight',
    'daylight',
    'evening',
    'evening',
    'night',
    'night',
  ]);
});

it('retains business identity and city history through an admin move', () => {
  using db = openLeagueDatabase();
  initializeWorldCities(db, 71);
  initializeCityEconomy(db, 71, Date.now());
  const [first, second] = db.prepare('SELECT id FROM world_cities ORDER BY id LIMIT 2').all();
  const business = saveBusiness(
    db,
    undefined,
    {
      name: 'Harbor Books',
      sector: 'books',
      size: 'small',
      cityId: first!.id,
    },
    Date.now(),
  );
  expect(() =>
    saveBusiness(
      db,
      business.id,
      {
        revision: business.revision,
        banner: '<svg onload="alert(1)"/>',
      },
      Date.now(),
    ),
  ).toThrow('self-contained SVG');
  const moved = saveBusiness(
    db,
    business.id,
    { cityId: second!.id, revision: business.revision },
    Date.now(),
  );
  expect(moved).toMatchObject({ id: business.id, cityId: second!.id });
  expect(
    db
      .prepare(
        "SELECT from_city_id,to_city_id FROM city_business_history WHERE business_id=? AND kind='relocated'",
      )
      .get(business.id),
  ).toEqual({ from_city_id: first!.id, to_city_id: second!.id });
  expect(() => removeCityBusinesses(db, String(first!.id))).toThrow('business history');
  expect(() => removeCityBusinesses(db, String(second!.id))).toThrow('business history');
});

it('keeps seeded business counts and club bonuses within policy across tiers', () => {
  const counts: Record<string, number[]> = {};
  const bonuses: Record<string, number[]> = {};
  for (const seed of [17, 71, 301]) {
    using db = openLeagueDatabase();
    initializeWorldCities(db, seed);
    initializeCityEconomy(db, seed, Date.now());
    initializeStandaloneLeagues(db, { seed, preset: 'short' });
    const classification = seed === 17 ? 'sun' : seed === 71 ? 'earth' : 'moon';
    db.prepare('UPDATE leagues SET classification=?').run(classification);
    for (const team of db.prepare('SELECT id FROM teams ORDER BY id').all())
      freezeClubSeasonFunding(db, String(team.id), 2);
    for (const row of db
      .prepare(
        `SELECT c.population,count(b.id) AS count FROM world_cities c
      JOIN city_businesses b ON b.city_id=c.id GROUP BY c.id`,
      )
      .all()) {
      const tier = populationTier(Number(row.population));
      (counts[tier] ??= []).push(Number(row.count));
      const [min, max] = cityEconomyPolicy.businessCounts[tier];
      expect(Number(row.count)).toBeGreaterThanOrEqual(min);
      expect(Number(row.count)).toBeLessThanOrEqual(max);
    }
    for (const row of db
      .prepare(
        `SELECT l.classification,a.annual_budget,a.farm_allowance,a.sponsorship_bonus
      FROM club_season_allocations a JOIN teams t ON t.id=a.team_id
      JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
      WHERE a.club_season_ordinal=2 AND a.source='automatic'`,
      )
      .all()) {
      const bonus = Number(row.sponsorship_bonus);
      const base = Number(row.annual_budget) - Number(row.farm_allowance) - bonus;
      expect(bonus).toBeLessThanOrEqual(Math.floor(base * cityEconomyPolicy.clubCap));
      (bonuses[String(row.classification)] ??= []).push(bonus / base);
    }
    expect(
      db
        .prepare(
          `SELECT 1 FROM business_annual_budgets b JOIN club_sponsorships s
      ON s.business_id=b.business_id AND s.year=b.year GROUP BY b.business_id,b.year
      HAVING sum(s.amount)>b.amount`,
        )
        .get(),
    ).toBeUndefined();
  }
  expect(Object.keys(counts)).toHaveLength(4);
  expect(Object.keys(bonuses).sort()).toEqual(['earth', 'moon', 'sun']);
});
