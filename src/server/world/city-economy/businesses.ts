import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  businessSectors,
  businessSizes,
  type CityBusiness,
  type BusinessSector,
  type BusinessSize,
  type PublicCityBusiness,
} from '#models/city-economy';
import type { CityTier } from '#models/world-enrichment';
import { cityEconomyPolicy as policy } from '#data/city-economy/policy';
import { populationTier } from '#data/generation/city-regions';
import { randomFor } from '#helpers/generation/selection';
import { availableBusinessName, businessProfile } from '#data/city-economy/business-generation';
import { conflict, invalid, missing, object, validateText } from '#server/application/management/errors';
import { parseArtwork } from '#server/application/management/artwork/svg-artwork';
import { inTransaction } from '#server/infrastructure/storage/database';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';

export function economyYear(now: number) {
  return Number(
    new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: hostTimeZone() }).format(now),
  );
}

export function initializeCityEconomy(db: DatabaseSync, seed: number, now: number) {
  const initialize = () => {
    db.prepare('INSERT OR IGNORE INTO city_economy_state VALUES(1,?,?)').run(
      seed,
      economyYear(now),
    );
    const state = db.prepare('SELECT seed,last_year FROM city_economy_state').get()!;
    for (const city of db.prepare('SELECT id,name,population FROM world_cities ORDER BY id').all())
      seedCity(db, city, Number(state.seed), Number(state.last_year));
  };
  if (db.isTransaction) initialize();
  else inTransaction(db, initialize);
}

export function ensureCityBusinesses(db: DatabaseSync, id: string) {
  // Earlier schema versions can provision cities before the economy migration.
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='city_economy_state'").get()) return;
  const state = db.prepare('SELECT seed,last_year FROM city_economy_state').get();
  const city = db.prepare('SELECT id,name,population FROM world_cities WHERE id=?').get(id);
  if (state && city) seedCity(db, city, Number(state.seed), Number(state.last_year));
}

// Remove only businesses with no history outside this city and no committed or pending deals.
export function removeCityBusinesses(db: DatabaseSync, cityId: string) {
  const referenced = db
    .prepare(
      `SELECT 1 FROM city_business_history h
    JOIN city_businesses b ON b.id=h.business_id
    WHERE (h.from_city_id=? OR h.to_city_id=? OR b.city_id=?)
      AND (b.city_id<>? OR coalesce(h.from_city_id,?)<>? OR coalesce(h.to_city_id,?)<>?)
    UNION ALL SELECT 1 FROM city_businesses b WHERE b.city_id=? AND (
      EXISTS(SELECT 1 FROM club_sponsorships s WHERE s.business_id=b.id) OR
      EXISTS(SELECT 1 FROM business_annual_budgets a WHERE a.business_id=b.id) OR
      EXISTS(SELECT 1 FROM club_sponsorship_overrides o WHERE o.business_id=b.id)) LIMIT 1`,
    )
    .get(cityId, cityId, cityId, cityId, cityId, cityId, cityId, cityId, cityId);
  if (referenced)
    conflict('This city has business history or sponsorships. Keep the city to preserve them.');
  db.prepare(
    'DELETE FROM city_business_history WHERE business_id IN (SELECT id FROM city_businesses WHERE city_id=?)',
  ).run(cityId);
  db.prepare('DELETE FROM city_businesses WHERE city_id=?').run(cityId);
}

function seedCity(db: DatabaseSync, city: Record<string, unknown>, seed: number, year: number) {
  const id = String(city.id);
  if (!db.prepare('INSERT OR IGNORE INTO city_business_seeds VALUES(?)').run(id).changes) return;
  generateCityBusinesses(db, city, seed, year);
}

function generateCityBusinesses(
  db: DatabaseSync,
  city: Record<string, unknown>,
  seed: number,
  year: number,
  generation?: string,
) {
  const id = String(city.id);
  const tier = populationTier(Number(city.population)) as CityTier;
  const [min, max] = policy.businessCounts[tier];
  const random = randomFor(seed, id + '/businesses/' + (generation ?? 'initial'));
  const count = min + Math.floor(random() * (max - min + 1));
  const names = new Set<string>();
  for (let i = 0; i < count; i++) {
    const profile = businessProfile(String(city.name), tier, i, random);
    const name = availableBusinessName(profile.name, names);
    names.add(name);
    const businessId = id + '/business/' + (generation ? generation + '/' : '') + i;
    db.prepare(
      "INSERT INTO city_businesses(id,name,sector,size,city_id,status) VALUES(?,?,?,?,?,'active')",
    ).run(businessId, name, profile.sector, profile.size, id);
    history(db, businessId, year, 'opened', null, id);
  }
  return count;
}

export function regenerateCityBusinesses(db: DatabaseSync, cityId: string, now: number) {
  return inTransaction(db, () => {
    const city = db.prepare('SELECT id,name,population FROM world_cities WHERE id=?').get(cityId);
    if (!city) missing('City not found.');
    const state = db.prepare('SELECT seed FROM city_economy_state').get();
    if (!state) conflict('The city economy is not initialized.');
    const year = economyYear(now);
    const active = db
      .prepare("SELECT id FROM city_businesses WHERE city_id=? AND status='active' ORDER BY id")
      .all(cityId);
    for (const business of active) {
      db.prepare("UPDATE city_businesses SET status='closed',revision=revision+1 WHERE id=?").run(
        business.id,
      );
      history(db, String(business.id), year, 'closed', cityId, null);
    }
    const generation = randomUUID();
    return { count: generateCityBusinesses(db, city, Number(state.seed), year, generation) };
  });
}

function history(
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

export function readBusinesses(
  db: DatabaseSync,
  cityId?: string,
  publicOnly = false,
): CityBusiness[] {
  return db
    .prepare(
      `SELECT id,name,sector,size,city_id AS cityId,status,revision,banner
    FROM city_businesses WHERE (? IS NULL OR city_id=?) AND (?=0 OR status='active') ORDER BY id`,
    )
    .all(cityId ?? null, cityId ?? null, Number(publicOnly)) as unknown as CityBusiness[];
}

export function readPublicBusinesses(
  db: DatabaseSync,
  cityId: string,
  limit?: number,
): PublicCityBusiness[] {
  const sponsors = db
    .prepare(
      `SELECT s.business_id,t.id,t.name FROM club_sponsorships s
      JOIN teams t ON t.id=s.team_id JOIN city_businesses b ON b.id=s.business_id
      WHERE b.city_id=? AND s.ordinal=(
        SELECT max(a.club_season_ordinal) FROM club_season_allocations a WHERE a.team_id=s.team_id
      ) ORDER BY t.name,t.id`,
    )
    .all(cityId);
  const byBusiness = new Map<string, { id: string; name: string }[]>();
  for (const sponsor of sponsors) {
    const id = String(sponsor.business_id);
    const teams = byBusiness.get(id) ?? [];
    teams.push({ id: String(sponsor.id), name: String(sponsor.name) });
    byBusiness.set(id, teams);
  }
  return readBusinesses(db, cityId, true)
    .sort(
      (a, b) =>
        businessSizes.indexOf(b.size) - businessSizes.indexOf(a.size) || a.id.localeCompare(b.id),
    )
    .slice(0, limit)
    .map(({ id, name, sector, size, banner }) => ({
      id,
      name,
      sector,
      size,
      banner,
      sponsors: byBusiness.get(id) ?? [],
    }));
}

export function saveBusiness(
  db: DatabaseSync,
  id: string | undefined,
  input: unknown,
  now: number,
) {
  return inTransaction(db, () => {
    const previous = id
      ? db.prepare('SELECT * FROM city_businesses WHERE id=?').get(id)
      : undefined;
    if (id && !previous) missing('Business not found.');
    const value = businessInput(db, input, previous);
    const key = id ?? randomUUID();
    const year = economyYear(now);
    if (id) updateBusiness(db, id, previous!, value, year);
    else {
      db.prepare(
        'INSERT INTO city_businesses(id,name,sector,size,city_id,status,banner) VALUES(?,?,?,?,?,?,?)',
      ).run(key, value.name, value.sector, value.size, value.cityId, value.status, value.banner);
      history(db, key, year, value.status === 'active' ? 'opened' : 'closed', null, value.cityId);
    }
    return readBusinesses(db).find((business) => business.id === key)!;
  });
}

function businessInput(db: DatabaseSync, input: unknown, previous?: Record<string, unknown>) {
  const row = object(input);
  const cityId = String(row.cityId ?? previous?.city_id ?? '');
  if (!db.prepare('SELECT 1 FROM world_cities WHERE id=?').get(cityId))
    invalid('Choose an existing city.');
  const sector = row.sector ?? previous?.sector;
  const size = row.size ?? previous?.size;
  const status = row.status ?? previous?.status ?? 'active';
  validateBusinessCategory(sector, size, status);
  return {
    cityId,
    sector: sector as BusinessSector,
    size: size as BusinessSize,
    status: status as 'active' | 'closed',
    name: validateText(row.name ?? previous?.name, 'business name'),
    banner:
      row.banner === undefined
        ? ((previous?.banner as string | null) ?? null)
        : validateBanner(row.banner),
    revision: Number(row.revision),
  };
}

function validateBusinessCategory(sector: unknown, size: unknown, status: unknown) {
  if (
    !businessSectors.includes(sector as BusinessSector) ||
    !businessSizes.includes(size as BusinessSize) ||
    (status !== 'active' && status !== 'closed')
  )
    invalid('Choose a valid business sector, size and status.');
}

function updateBusiness(
  db: DatabaseSync,
  id: string,
  previous: Record<string, unknown>,
  value: ReturnType<typeof businessInput>,
  year: number,
) {
  if (
    !db
      .prepare(
        `UPDATE city_businesses SET name=?,sector=?,size=?,city_id=?,status=?,banner=?,revision=revision+1
    WHERE id=? AND revision=?`,
      )
      .run(
        value.name,
        value.sector,
        value.size,
        value.cityId,
        value.status,
        value.banner,
        id,
        value.revision,
      ).changes
  )
    conflict();
  if (previous.city_id !== value.cityId)
    history(db, id, year, 'relocated', String(previous.city_id), value.cityId);
  if (previous.status !== value.status)
    history(
      db,
      id,
      year,
      value.status === 'active' ? 'opened' : 'closed',
      value.cityId,
      value.cityId,
    );
  history(db, id, year, 'edited', value.cityId, value.cityId);
}

function validateBanner(value: unknown): string | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || Buffer.byteLength(value) > 1_000_000)
    invalid('Choose an SVG of 1 MB or smaller.');
  try {
    return parseArtwork(value, 'logo', { ignoreUnknownStyles: true }).svg;
  } catch {
    return invalid('Choose a self-contained SVG.');
  }
}
