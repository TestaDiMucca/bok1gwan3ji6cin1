import { generateCityPopulation } from '#server/cities/population/population';
import { readWorldMap } from '#server/worlds/world-map';
import { readRegions } from '#server/cities/regions/regions';
import { readCity, readCities, refreshMixedCities } from '#server/cities/repository';
import { saveEnrichedCity, initializeCity } from '#server/cities/editor';
import { readInterests } from '#server/players/interests';
export { readCity } from '#server/cities/repository';
import { hostTimeZone } from '#server/worlds/host-time-zone';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { pick, randomFor } from '#helpers/generation/selection';
import { pointOnLand } from '#helpers/world-map';
import type { NamePool, PoolKind, WorldSettings } from '#models/management';
import { locationNames } from '#data/generation/name-pools';
import { rosterPlayerName } from '#server/seeding/players/localized-player-names';
import { inTransaction } from '#server/storage/database';
import { conflict, invalid, missing, object, validateText } from '#server/management/errors';

const poolKinds = ['city', 'league', 'first', 'last'] as const;

export function readWorld(db: DatabaseSync, includePools = false) {
  const world = db
    .prepare('SELECT name,pools,revision,abroad_share,origin_backfill FROM world_settings')
    .get()!;
  return {
    name: String(world.name),
    regions: readRegions(db),
    map: readWorldMap(db),
    timeZone: hostTimeZone(),
    abroadShare: Number(world.abroad_share),
    originBackfill: JSON.parse(String(world.origin_backfill)),
    revision: Number(world.revision),
    pools: (includePools ? JSON.parse(String(world.pools)) : []) as NamePool[],
    cities: readCities(db),
    interests: readInterests(db),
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
      .all(Number(includePools), Number(includePools), Number(includePools)),
  };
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

export function saveWorld(db: DatabaseSync, value: unknown) {
  const row = object(value);
  const pools = row.pools === undefined ? readWorld(db, true).pools : namePools(row.pools);
  const abroadShare = row.abroadShare ?? readWorld(db).abroadShare;
  if (
    typeof abroadShare !== 'number' ||
    !Number.isFinite(abroadShare) ||
    abroadShare < 0 ||
    abroadShare > 1
  )
    invalid('Choose an abroad share between 0 and 1.');
  const changed = db
    .prepare(
      'UPDATE world_settings SET name=?,pools=?,abroad_share=?,revision=revision+1 WHERE id=1 AND revision=?',
    )
    .run(
      validateText(row.name, 'world name'),
      JSON.stringify(pools),
      abroadShare,
      Number(row.revision),
    );
  if (!changed.changes) conflict();
  return readWorld(db, true);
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
    if (!db.prepare('DELETE FROM world_cities WHERE id=? AND revision=?').run(id, revision).changes)
      conflict();
    refreshMixedCities(db);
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

export function previewNames(settings: Pick<WorldSettings, 'pools'>, seed: number, locale: string) {
  const random = randomFor(seed, locale);
  const use = (kind: PoolKind) => {
    const pool =
      settings.pools.find((candidate) => candidate.kind === kind && candidate.locale === locale) ??
      settings.pools.find((candidate) => candidate.kind === kind && candidate.locale === '*');
    return pool && random() < pool.weight ? pick(pool.names, random) : undefined;
  };
  return Array.from({ length: 5 }, () => {
    const native = rosterPlayerName(random, undefined, locale, true);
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
