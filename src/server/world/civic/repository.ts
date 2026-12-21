import type { DatabaseSync } from 'node:sqlite';
import {
  civicGenders,
  type CivicFigure,
  type CivicGender,
  type CivicMapFigure,
  type CivicVisitPage,
} from '#models/world/civic';
import {
  conflict,
  invalid,
  missing,
  object,
  validateText,
} from '#server/application/management/errors';
import { validateInterests } from '#server/baseball/players/interests';
import {
  readableCivicPortrait,
  validatedCivicPortrait,
} from '#server/application/management/portraits';
import { displayPlayerName } from '#server/baseball/players/display-name';
import type { Player } from '#models/exhibition';
import { randomUUID } from 'node:crypto';
import { afterDays, civicDay, civicVisitDays } from './calendar.ts';

const figureSelect = `SELECT f.id,f.name,f.gender,f.interests,f.portrait,f.influence,f.revision,f.starred,f.locked,
  (SELECT id FROM players WHERE id=f.source_player_id AND public_known=1) AS source_player_id,v.arrival,
  (SELECT json_group_array(json_object('id',p.id,'name',json_extract(p.player,'$.name'),
    'firstName',json_extract(p.player,'$.firstName'),'lastName',json_extract(p.player,'$.lastName'))
    ORDER BY cf.position) FROM civic_favorites cf JOIN players p ON p.id=cf.player_id
    WHERE cf.figure_id=f.id AND p.public_known=1) AS favorites,
  h.id AS homeId,h.name AS homeName,c.id AS cityId,c.name AS cityName
  FROM civic_figures f JOIN world_cities h ON h.id=f.hometown_id
  JOIN civic_visits v ON v.figure_id=f.id AND v.departure IS NULL
  JOIN world_cities c ON c.id=v.city_id`;

function figureRow(row: Record<string, unknown>): CivicFigure {
  const gender = row.gender as CivicGender;
  return {
    id: String(row.id),
    name: String(row.name),
    gender,
    hometown: { id: String(row.homeId), name: String(row.homeName) },
    currentCity: { id: String(row.cityId), name: String(row.cityName) },
    arrival: String(row.arrival),
    interests: JSON.parse(String(row.interests)),
    portrait: readableCivicPortrait(gender, JSON.parse(String(row.portrait))),
    influence: Number(row.influence),
    starred: Boolean(row.starred),
    locked: Boolean(row.locked),
    sourcePlayerId: row.source_player_id == null ? undefined : String(row.source_player_id),
    favorites: (
      JSON.parse(String(row.favorites)) as Pick<Player, 'id' | 'name' | 'firstName' | 'lastName'>[]
    ).map((player) => ({ id: player.id, name: displayPlayerName(player).name })),
    revision: Number(row.revision),
  };
}

export function readCivicFigures(db: DatabaseSync, city?: string) {
  return db
    .prepare(figureSelect + ' WHERE (? IS NULL OR v.city_id=?) ORDER BY f.name,f.id')
    .all(city ?? null, city ?? null)
    .map(figureRow);
}

export function readCivicFigure(db: DatabaseSync, id: string) {
  const row = db.prepare(figureSelect + ' WHERE f.id=?').get(id);
  return row ? figureRow(row) : undefined;
}

export function readCivicMap(db: DatabaseSync): CivicMapFigure[] {
  return db
    .prepare(
      `SELECT f.id,f.name,f.gender,f.portrait,v.city_id FROM civic_figures f
       JOIN civic_visits v ON v.figure_id=f.id AND v.departure IS NULL
       ORDER BY f.influence DESC,f.id`,
    )
    .all()
    .map((row) => {
      const gender = row.gender as CivicGender;
      return {
        id: String(row.id),
        name: String(row.name),
        gender,
        cityId: String(row.city_id),
        portrait: readableCivicPortrait(gender, JSON.parse(String(row.portrait))),
      };
    });
}

// Bound each management history response and fetch one extra visit to detect the next page.
const visitPageSize = 20;
export function readCivicVisits(db: DatabaseSync, id: string, page: number): CivicVisitPage {
  if (!db.prepare('SELECT 1 FROM civic_figures WHERE id=?').get(id))
    missing('Civic figure not found.');
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) invalid('Choose a valid page.');
  const rows = db
    .prepare(
      `SELECT v.arrival,v.departure,c.id,c.name FROM civic_visits v
    JOIN world_cities c ON c.id=v.city_id WHERE v.figure_id=?
    ORDER BY v.arrival DESC LIMIT ? OFFSET ?`,
    )
    .all(id, visitPageSize + 1, (page - 1) * visitPageSize);
  return {
    visits: rows.slice(0, visitPageSize).map((row) => ({
      city: { id: String(row.id), name: String(row.name) },
      arrival: String(row.arrival),
      departure: row.departure as string | null,
    })),
    hasNext: rows.length > visitPageSize,
  };
}

export function createCivicFigure(db: DatabaseSync, input: unknown) {
  const value = object(input);
  const home = typeof value.hometownId === 'string' ? value.hometownId : '';
  if (!db.prepare('SELECT 1 FROM world_cities WHERE id=?').get(home)) invalid('Choose a hometown.');
  if (!civicGenders.includes(value.gender as CivicGender)) invalid('Choose a gender.');
  const id = randomUUID();
  const day = civicDay(Date.now());
  db.prepare(
    'INSERT INTO civic_figures(id,name,gender,hometown_id,interests,portrait,next_day) VALUES(?,?,?,?,?,?,?)',
  ).run(
    id,
    validateText(value.name, 'name'),
    String(value.gender),
    home,
    '[]',
    '{}',
    afterDays(day, civicVisitDays),
  );
  db.prepare('INSERT INTO civic_visits(figure_id,city_id,arrival) VALUES(?,?,?)').run(
    id,
    home,
    day,
  );
  return saveCivicFigure(db, id, { ...value, revision: 0 });
}

export function saveCivicFigure(db: DatabaseSync, id: string, input: unknown) {
  const value = object(input);
  const gender = value.gender as CivicGender;
  if (!civicGenders.includes(gender)) invalid('Choose a gender.');
  const hometown = typeof value.hometownId === 'string' ? value.hometownId : '';
  if (!db.prepare('SELECT 1 FROM world_cities WHERE id=?').get(hometown))
    invalid('Choose a hometown.');
  const name = validateText(value.name, 'name');
  const interests = validateInterests(db, value.interests);
  const portrait = validatedCivicPortrait(value.portrait, gender);
  const revision = value.revision;
  if (
    (value.starred !== undefined && typeof value.starred !== 'boolean') ||
    (value.locked !== undefined && typeof value.locked !== 'boolean')
  )
    invalid('Choose valid civic settings.');
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) conflict();
  if (
    !db
      .prepare(
        `UPDATE civic_figures SET name=?,gender=?,hometown_id=?,interests=?,portrait=?,
    starred=coalesce(?,starred),locked=coalesce(?,locked),revision=revision+1 WHERE id=? AND revision=?`,
      )
      .run(
        name,
        gender,
        hometown,
        JSON.stringify(interests),
        JSON.stringify(portrait),
        value.starred == null ? null : Number(value.starred),
        value.locked == null ? null : Number(value.locked),
        id,
        revision,
      ).changes
  )
    conflict();
  return figureRow(db.prepare(figureSelect + ' WHERE f.id=?').get(id)!);
}

export function preventReferencedCivicCityDeletion(db: DatabaseSync, id: string) {
  if (
    db
      .prepare(
        `SELECT 1 FROM civic_figures WHERE hometown_id=? UNION ALL
    SELECT 1 FROM civic_visits WHERE city_id=? LIMIT 1`,
      )
      .get(id, id)
  )
    conflict('This city has civic hometowns or visits. Keep the city to preserve them.');
}
