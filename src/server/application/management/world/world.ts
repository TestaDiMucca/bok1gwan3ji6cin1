import { preventReferencedCivicCityDeletion } from '#server/world/civic/repository';
import { refreshRailNetwork } from '#server/world/rail/repository';
import { removeCityBusinesses } from '#server/world/city-economy/businesses';
import { generateCityPopulation } from '#server/world/cities/population/population';
import { readWorldMap } from '#server/world/lifecycle/world-map';
import { readRegions } from '#server/world/cities/regions/regions';
import { readCity, readCities, refreshMixedCities } from '#server/world/cities/repository';
import { saveEnrichedCity, initializeCity } from '#server/world/cities/editor';
import { readInterests } from '#server/baseball/players/interests';
export { readCity } from '#server/world/cities/repository';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { pick, randomFor } from '#helpers/generation/selection';
import { pointOnLand } from '#helpers/world-map';
import type { NamePool, PoolKind, WorldSettings } from '#models/management';
import { locationNames } from '#data/generation/name-pools';
import { rosterPlayerName } from '#server/world/seeding/players/localized-player-names';
import { inTransaction } from '#server/infrastructure/storage/database';
import { setAgingEnabled } from '#server/baseball/players/time/clock';
import {
  conflict,
  invalid,
  missing,
  object,
  validateText,
} from '#server/application/management/errors';
import { ManagementError } from '#errors/custom-errors';

const poolKinds = ['city', 'league', 'first', 'last'] as const;

export function readWorldSettings(db: DatabaseSync, includePools = false) {
  const world = db
    .prepare(
      `SELECT name,revision,abroad_share,origin_backfill,aging_enabled,civic_min,civic_max${includePools ? ',pools' : ''} FROM world_settings`,
    )
    .get()!;
  return {
    name: String(world.name),
    timeZone: hostTimeZone(),
    abroadShare: Number(world.abroad_share),
    agingEnabled: Boolean(world.aging_enabled),
    civicMin: Number(world.civic_min),
    civicMax: Number(world.civic_max),
    originBackfill: JSON.parse(String(world.origin_backfill)),
    revision: Number(world.revision),
    pools: (includePools ? JSON.parse(String(world.pools)) : []) as NamePool[],
  };
}

export function readWorldView(db: DatabaseSync, management = false) {
  const settings = management
    ? readWorldSettings(db, true)
    : {
        name: String(db.prepare('SELECT name FROM world_settings WHERE id=1').get()?.name),
        timeZone: hostTimeZone(),
      };
  return {
    ...(management ? settings : { name: settings.name, timeZone: settings.timeZone }),
    regions: readRegions(db),
    map: readWorldMap(db),
    cities: readCities(db),
    businessCounts: Object.fromEntries(
      db
        .prepare(
          "SELECT city_id,count(*) AS total FROM city_businesses WHERE status='active' GROUP BY city_id",
        )
        .all()
        .map((row) => [String(row.city_id), Number(row.total)]),
    ) as Record<string, number>,
    ...(management ? { interests: readInterests(db) } : {}),
    clubs: db
      .prepare(
        `SELECT t.id,t.name,t.city_id AS cityId,d.league_id AS leagueId,
        CASE WHEN ? THEN t.primary_color ELSE coalesce(b.primary_color,t.primary_color) END AS color,
        CASE WHEN ? THEN t.logo_id ELSE coalesce(b.logo_id,t.logo_id) END AS logoId,
        CASE WHEN ? THEN t.secondary_color ELSE coalesce(b.secondary_color,t.secondary_color) END AS secondaryColor
      FROM teams t JOIN divisions d ON d.id=t.division_id
      JOIN leagues l ON l.id=d.league_id AND l.competition_kind='ordinary'
      JOIN seasons s ON s.league_id=d.league_id AND s.number=(SELECT max(number) FROM seasons WHERE league_id=d.league_id)
      JOIN season_clubs sc ON sc.season_id=s.id AND sc.team_id=t.id
      LEFT JOIN season_club_branding b ON b.season_id=sc.season_id AND b.team_id=sc.team_id
      WHERE t.city_id IS NOT NULL ORDER BY t.name`,
      )
      .all(Number(management), Number(management), Number(management)),
  };
}

/** Read the complete management view for callers that need its map and cities. */
export function readWorld(db: DatabaseSync, includePools = false) {
  const view = readWorldView(db, includePools);
  return includePools ? view : { ...view, ...readWorldSettings(db), interests: readInterests(db) };
}

function parsePool(value: unknown): NamePool {
  const row = object(value);
  if (!poolKinds.includes(row.kind as PoolKind)) invalid('Choose a supported name pool.');
  if (
    typeof row.weight !== 'number' ||
    !Number.isFinite(row.weight) ||
    row.weight < 0 ||
    row.weight > 1
  )
    invalid('Set pool chance from 0 to 1.');
  if (!Array.isArray(row.names) || row.names.length < 1 || row.names.length > 200)
    invalid('Enter between 1 and 200 names per pool.');
  return {
    kind: row.kind as PoolKind,
    locale: validateText(row.locale, 'locale', 32),
    weight: row.weight,
    names: row.names.map((name) => validateText(name, 'name', 80)),
  };
}

export function namePools(input: unknown): NamePool[] {
  if (!Array.isArray(input) || input.length > 64) invalid('Use up to 64 name pools.');
  const pools = input.map(parsePool);
  if (new Set(pools.map(({ kind, locale }) => `${kind}:${locale}`)).size !== pools.length)
    invalid('Keep one pool per kind and locale.');
  return pools;
}

function civicSettings(
  db: DatabaseSync,
  row: Record<string, unknown>,
  settings: ReturnType<typeof readWorldSettings>,
) {
  const civicMin = row.civicMin ?? settings.civicMin;
  const civicMax = row.civicMax ?? settings.civicMax;
  if (
    typeof civicMin !== 'number' ||
    typeof civicMax !== 'number' ||
    !Number.isSafeInteger(civicMin) ||
    !Number.isSafeInteger(civicMax) ||
    civicMin < 0 ||
    civicMax > 100 ||
    civicMin > civicMax
  )
    throw new ManagementError(400, 'Choose a civic population range from 0 to 100.', {
      civicMin: 'Enter a whole number from 0 to 100.',
      civicMax: 'Enter a whole number from 0 to 100, at least as large as the minimum.',
    });
  if (civicMax < Number(db.prepare('SELECT count(*) AS n FROM civic_figures').get()!.n))
    invalid('The maximum cannot be below the current civic population.');
  if (row.agingEnabled !== undefined && typeof row.agingEnabled !== 'boolean')
    invalid('Choose whether aging is enabled.');
  return { civicMin, civicMax };
}

export function saveWorld(db: DatabaseSync, value: unknown) {
  const row = object(value);
  const settings = readWorldSettings(db, true);
  const { civicMin, civicMax } = civicSettings(db, row, settings);
  const pools = row.pools === undefined ? settings.pools : namePools(row.pools);
  const abroadShare = row.abroadShare ?? settings.abroadShare;
  if (
    typeof abroadShare !== 'number' ||
    !Number.isFinite(abroadShare) ||
    abroadShare < 0 ||
    abroadShare > 1
  )
    invalid('Choose an abroad share between 0 and 1.');
  const changed = db
    .prepare(
      'UPDATE world_settings SET name=?,pools=?,abroad_share=?,civic_min=?,civic_max=?,revision=revision+1 WHERE id=1 AND revision=?',
    )
    .run(
      validateText(row.name, 'world name'),
      JSON.stringify(pools),
      abroadShare,
      civicMin,
      civicMax,
      Number(row.revision),
    );
  if (!changed.changes) conflict();
  if (typeof row.agingEnabled === 'boolean') setAgingEnabled(db, row.agingEnabled, Date.now());
  return readWorldView(db, true);
}

export function saveCity(db: DatabaseSync, id: string | undefined, value: unknown) {
  return saveEnrichedCity(db, id, value);
}

export function deleteCity(db: DatabaseSync, id: string, revision: number) {
  inTransaction(db, () => {
    if (!readCity(db, id)) missing('City not found.');
    if (db.prepare('SELECT 1 FROM world_parks WHERE city_id=? LIMIT 1').get(id))
      conflict('Delete or move the city parks before deleting this city.');
    if (
      db
        .prepare(
          `SELECT 1 FROM teams WHERE city_id=? UNION ALL
      SELECT 1 FROM league_drafts d,json_each(d.configuration,'$.divisions') j,json_each(j.value,'$.teams') t
      WHERE json_extract(t.value,'$.cityId')=? UNION ALL
      SELECT 1 FROM players WHERE coalesce(json_extract(player,'$.hometown'),json_extract(player,'$.birthplace.cityId'))=? LIMIT 1`,
        )
        .get(id, id, id)
    )
      conflict('Move clubs, players, and season drafts to another city first.');
    preventReferencedCivicCityDeletion(db, id);
    if (db.prepare('SELECT 1 FROM city_events WHERE city_id=? LIMIT 1').get(id))
      conflict('Keep this city to preserve its event calendar.');
    removeCityBusinesses(db, id);
    if (!db.prepare('DELETE FROM world_cities WHERE id=? AND revision=?').run(id, revision).changes)
      conflict();
    refreshMixedCities(db);
    refreshRailNetwork(db);
  });
}

export function ensureCity(db: DatabaseSync, name: string, stableId?: string): string {
  const existing = db
    .prepare('SELECT id FROM world_cities WHERE name=? ORDER BY id LIMIT 1')
    .get(name);
  if (existing) return String(existing.id);
  const id = stableId ?? randomUUID();
  const random = randomFor(91241, name);
  const { x, y } = pointOnLand(random, readWorldMap(db)?.land);
  db.prepare('INSERT INTO world_cities(id,name,x,y,population) VALUES (?,?,?,?,?)').run(
    id,
    name,
    x,
    y,
    generateCityPopulation('topLevel', 91241, name),
  );
  initializeCity(db, id, x, y);
  return id;
}

export function previewNames(
  settings: Pick<WorldSettings, 'pools'>,
  seed: number,
  locale: string,
  sex: 'male' | 'female' = 'male',
) {
  const random = randomFor(seed, locale);
  const use = (kind: PoolKind) => {
    const pool =
      settings.pools.find((candidate) => candidate.kind === kind && candidate.locale === locale) ??
      settings.pools.find((candidate) => candidate.kind === kind && candidate.locale === '*');
    return pool && random() < pool.weight ? pick(pool.names, random) : undefined;
  };
  return Array.from({ length: 5 }, () => {
    const native = rosterPlayerName(random, undefined, locale, true, sex);
    const firstName = use('first') ?? native.firstName;
    const lastName = use('last') ?? native.lastName;
    return {
      city: use('city') ?? pick(locationNames, random).name,
      league: use('league') ?? `${pick(locationNames, random).name} Baseball League`,
      firstName,
      lastName,
    };
  });
}
