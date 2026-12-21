import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CityEvent } from '#models/world/civic-economy';
import { missing, invalid, object, validateText } from '#server/application/management/errors';

const eventFields = 'id,name,day,cancelled';
// Bound public and management event lists to the most relevant calendar window.
const eventLimit = 30;

export function readCityEvents(db: DatabaseSync, city: string, today: string): CityEvent[] {
  return readCityEventPage(db, city, today, 1).events;
}

export function readCityEventPage(db: DatabaseSync, city: string, today: string, page: number) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) invalid('Choose a valid page.');
  const rows = db
    .prepare(
      `SELECT ${eventFields} FROM city_events WHERE city_id=?
    ORDER BY day<? ASC, CASE WHEN day>=? THEN day END, day DESC, id LIMIT ? OFFSET ?`,
    )
    .all(city, today, today, eventLimit + 1, (page - 1) * eventLimit);
  const events: CityEvent[] = rows.slice(0, eventLimit).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    day: String(row.day),
    cancelled: Boolean(row.cancelled),
  }));
  return { events, hasNext: rows.length > eventLimit };
}

export function createCityEvent(db: DatabaseSync, city: string, input: unknown) {
  if (!db.prepare('SELECT 1 FROM world_cities WHERE id=?').get(city)) missing('City not found.');
  const fields = object(input);
  const day = String(fields.day ?? '');
  const date = new Date(day + 'T00:00:00Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== day
  )
    invalid('Enter a valid event date.');
  const event = {
    id: randomUUID(),
    name: validateText(fields.name, 'event name'),
    day,
    cancelled: false,
  };
  db.prepare('INSERT INTO city_events(id,city_id,name,day) VALUES(?,?,?,?)').run(
    event.id,
    city,
    event.name,
    day,
  );
  return event;
}

export function cancelCityEvent(db: DatabaseSync, city: string, id: string) {
  if (
    !db.prepare('UPDATE city_events SET cancelled=1 WHERE city_id=? AND id=?').run(city, id).changes
  )
    missing('City event not found.');
  return { cancelled: true };
}
