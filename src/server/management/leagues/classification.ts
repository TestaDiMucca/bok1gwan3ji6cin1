import { rebaseCityBudget } from '#server/offseason/finance/city-budget';
import type { DatabaseSync } from 'node:sqlite';
import { cityCanHost, leagueClasses, type LeagueClass } from '#models/league/classification';
import { readCity } from '#server/management/world/world';
import { conflict, invalid } from '#server/management/errors';

export function parseClass(value: unknown, fallback: LeagueClass = 'sun'): LeagueClass {
  if (value === undefined) return fallback;
  const selected = leagueClasses.find((entry) => entry === value);
  if (!selected) invalid('Choose an available league classification.');
  return selected;
}

export function parseMotto(value: unknown, fallback = ''): string {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.trim().length > 160)
    invalid('Use a motto of up to 160 characters.');
  return value.trim();
}

export function changeClassification(db: DatabaseSync, id: string, next: LeagueClass) {
  const league = db.prepare('SELECT classification,class_locked FROM leagues WHERE id=?').get(id)!;
  if (league.classification === next) return;
  if (league.class_locked) conflict('Classification is locked after the first game starts.');
  const cities = db
    .prepare(
      `SELECT DISTINCT city_id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id=?`,
    )
    .all(id);
  for (const row of cities) {
    const city = readCity(db, String(row.city_id));
    if (!city || !cityCanHost(next, city.hostTier))
      invalid('A current host city cannot host this classification.');
  }
  for (const team of db
    .prepare(
      'SELECT t.id,t.city_id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id=?',
    )
    .all(id)) {
    const city = readCity(db, String(team.city_id));
    if (city)
      rebaseCityBudget(
        db,
        String(team.id),
        { classification: league.classification as LeagueClass, city },
        { classification: next, city },
      );
  }
  db.prepare('UPDATE seasons SET classification=? WHERE league_id=?').run(next, id);
}
