import type { DatabaseSync } from 'node:sqlite';
import { cityEconomyPolicy as policy } from '#data/city-economy/policy';
import { populationTier } from '#data/generation/city-regions';
import { availableBusinessName, businessProfile } from '#data/city-economy/business-generation';
import type { CityTier } from '#models/world-enrichment';
import { pick, randomFor } from '#helpers/generation/selection';
import { economyYear } from './businesses.ts';

export function processCityEconomyYear(db: DatabaseSync, now: number) {
  const state = db.prepare('SELECT seed,last_year FROM city_economy_state').get();
  if (!state) return;
  const year = economyYear(now);
  const last = Number(state.last_year);
  if (year <= last) return;
  const seed = Number(state.seed);
  const cities = db.prepare('SELECT id,name,population FROM world_cities ORDER BY id').all();
  const businesses = db
    .prepare("SELECT id,city_id FROM city_businesses WHERE status='active' ORDER BY id")
    .all();
  for (const business of businesses) {
    const id = String(business.id);
    const city = String(business.city_id);
    const random = randomFor(seed, id + '/year/' + year);
    if (random() < policy.closureChance) {
      db.prepare("UPDATE city_businesses SET status='closed',revision=revision+1 WHERE id=?").run(
        id,
      );
      change(db, id, year, 'closed', city, null);
    } else if (random() < policy.relocationChance) {
      const destinations = cities.filter((item) => item.id !== city);
      if (!destinations.length) continue;
      const destination = String(pick(destinations, random).id);
      db.prepare('UPDATE city_businesses SET city_id=?,revision=revision+1 WHERE id=?').run(
        destination,
        id,
      );
      change(db, id, year, 'relocated', city, destination);
    }
  }
  for (const city of cities) {
    const random = randomFor(seed, String(city.id) + '/opening/' + year);
    if (random() >= policy.openingChance) continue;
    const id = 'opening/' + year + '/' + String(city.id);
    const profile = businessProfile(
      String(city.name),
      populationTier(Number(city.population)) as CityTier,
      3,
      random,
    );
    const names = new Set(
      db
        .prepare("SELECT name FROM city_businesses WHERE city_id=? AND status='active'")
        .all(city.id)
        .map(({ name }) => String(name)),
    );
    db.prepare(
      "INSERT INTO city_businesses(id,name,sector,size,city_id,status) VALUES(?,?,?,?,?,'active')",
    ).run(id, availableBusinessName(profile.name, names), profile.sector, profile.size, city.id);
    change(db, id, year, 'opened', null, String(city.id));
  }
  db.prepare('INSERT INTO city_economy_years(year,skipped_from) VALUES(?,?)').run(
    year,
    year > last + 1 ? last + 1 : null,
  );
  db.prepare('UPDATE city_economy_state SET last_year=? WHERE singleton=1').run(year);
}

function change(
  db: DatabaseSync,
  id: string,
  year: number,
  kind: string,
  from: string | null,
  to: string | null,
) {
  db.prepare(
    'INSERT INTO city_business_history(business_id,year,kind,from_city_id,to_city_id) VALUES(?,?,?,?,?)',
  ).run(id, year, kind, from, to);
}
