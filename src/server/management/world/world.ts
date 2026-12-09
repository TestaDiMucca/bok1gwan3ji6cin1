import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { pick, randomFor } from '#helpers/generation/selection';
import { onLand, pointOnLand } from '#helpers/world-map';
import type { NamePool, PoolKind, WorldCity, WorldSettings } from '#models/management';
import { locationNames } from '#data/generation/name-pools';
import { rosterPlayerName } from '#server/seeding/players/localized-player-names';
import { inTransaction } from '#server/storage/database';
import {
  conflict,
  invalid,
  missing,
  object,
  validateText,
  validateZone,
} from '#server/management/errors';

const poolKinds = ['city', 'league', 'first', 'last'] as const;
const citySelect = 'SELECT id,name,time_zone AS timeZone,x,y,revision FROM world_cities';

export function readWorld(db: DatabaseSync, includePools = false) {
  const world = db
    .prepare('SELECT name,time_zone AS timeZone,pools,revision FROM world_settings')
    .get()!;
  return {
    name: String(world.name),
    timeZone: String(world.timeZone),
    revision: Number(world.revision),
    pools: (includePools ? JSON.parse(String(world.pools)) : []) as NamePool[],
    cities: db.prepare(`${citySelect} ORDER BY name,id`).all() as unknown as WorldCity[],
    clubs: db
      .prepare(
        `SELECT t.id,t.name,t.city_id AS cityId,d.league_id AS leagueId,
      CASE WHEN ? THEN t.primary_color ELSE coalesce(b.primary_color,t.primary_color) END AS color
      FROM teams t JOIN divisions d ON d.id=t.division_id
      JOIN seasons s ON s.league_id=d.league_id AND s.number=(SELECT max(number) FROM seasons WHERE league_id=d.league_id)
      JOIN season_clubs sc ON sc.season_id=s.id AND sc.team_id=t.id
      LEFT JOIN season_club_branding b ON b.season_id=sc.season_id AND b.team_id=sc.team_id
      WHERE t.city_id IS NOT NULL ORDER BY t.name`,
      )
      .all(Number(includePools)),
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
  const pools = namePools(row.pools);
  const changed = db
    .prepare(
      'UPDATE world_settings SET name=?,time_zone=?,pools=?,revision=revision+1 WHERE id=1 AND revision=?',
    )
    .run(
      validateText(row.name, 'world name'),
      validateZone(row.timeZone),
      JSON.stringify(pools),
      Number(row.revision),
    );
  if (!changed.changes) conflict();
  return readWorld(db, true);
}

export function readCity(db: DatabaseSync, id: string) {
  return db.prepare(`${citySelect} WHERE id=?`).get(id) as WorldCity | undefined;
}

export function saveCity(db: DatabaseSync, id: string | undefined, value: unknown) {
  const row = object(value);
  if (typeof row.x !== 'number' || typeof row.y !== 'number' || !onLand(row.x, row.y))
    invalid('Choose a location on land.');
  const args = [
    validateText(row.name, 'city name'),
    validateZone(row.timeZone),
    row.x,
    row.y,
  ] as const;
  if (!id) {
    const created = randomUUID();
    db.prepare('INSERT INTO world_cities(id,name,time_zone,x,y) VALUES (?,?,?,?,?)').run(
      created,
      ...args,
    );
    return readCity(db, created);
  }
  return inTransaction(db, () => {
    const changed = db
      .prepare(
        'UPDATE world_cities SET name=?,time_zone=?,x=?,y=?,revision=revision+1 WHERE id=? AND revision=?',
      )
      .run(...args, id, Number(row.revision));
    if (!changed.changes) conflict();
    db.prepare('UPDATE teams SET location=?,revision=revision+1 WHERE city_id=?').run(args[0], id);
    return readCity(db, id);
  });
}

export function deleteCity(db: DatabaseSync, id: string, revision: number) {
  inTransaction(db, () => {
    if (!readCity(db, id)) missing('City not found.');
    if (
      db
        .prepare(
          `SELECT 1 FROM teams WHERE city_id=? UNION ALL
      SELECT 1 FROM league_drafts d,json_each(d.configuration,'$.divisions') j,json_each(j.value,'$.teams') t
      WHERE json_extract(t.value,'$.cityId')=? UNION ALL
      SELECT 1 FROM roster_players WHERE json_extract(player,'$.hometown')=? UNION ALL
      SELECT 1 FROM unsigned_players WHERE json_extract(player,'$.hometown')=? LIMIT 1`,
        )
        .get(id, id, id, id)
    )
      conflict('Move clubs, players, and season drafts to another city first.');
    if (!db.prepare('DELETE FROM world_cities WHERE id=? AND revision=?').run(id, revision).changes)
      conflict();
  });
}

export function ensureCity(db: DatabaseSync, name: string, timeZone: string): string {
  const existing = db
    .prepare('SELECT id FROM world_cities WHERE name=? AND time_zone=? ORDER BY id LIMIT 1')
    .get(name, timeZone);
  if (existing) return String(existing.id);
  const id = randomUUID();
  const random = randomFor(91241, `${name}/${timeZone}`);
  const { x, y } = pointOnLand(random);
  db.prepare('INSERT INTO world_cities(id,name,time_zone,x,y) VALUES (?,?,?,?,?)').run(
    id,
    name,
    timeZone,
    x,
    y,
  );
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
    const native = rosterPlayerName(random, undefined, locale);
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
