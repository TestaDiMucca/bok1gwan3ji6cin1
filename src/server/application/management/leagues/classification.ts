import { rebaseCityBudget } from '#server/baseball/offseason/finance/city-budget';
import type { DatabaseSync } from 'node:sqlite';
import { cityCanHost, leagueClasses, type LeagueClass } from '#models/league/classification';
import { readCity } from '#server/application/management/world/world';
import { conflict, invalid } from '#server/application/management/errors';
import { validateFarmLinks } from '#server/baseball/farms/affiliations/policy';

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
  const links = db
    .prepare(
      'SELECT parent_team_id AS parentTeamId,farm_team_id AS farmTeamId,kind,active FROM club_farm_links',
    )
    .all()
    .map((row) => ({
      parentTeamId: String(row.parentTeamId),
      farmTeamId: String(row.farmTeamId),
      kind: row.kind as 'automatic' | 'explicit',
      active: Boolean(row.active),
    }));
  if (links.length) {
    const clubs = db
      .prepare(
        `SELECT t.id,l.classification,l.archived,l.competition_kind AS competitionKind
         FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id`,
      )
      .all()
      .map((row) => ({
        id: String(row.id),
        worldKey: 'current-database',
        classification: String(row.classification) as LeagueClass,
        archived: Boolean(row.archived),
        competitionKind: String(row.competitionKind) as 'ordinary' | 'farm',
      }));
    const leagueTeamIds = new Set(
      db
        .prepare(
          'SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id=?',
        )
        .all(id)
        .map((row) => String(row.id)),
    );
    validateFarmLinks(
      clubs.map((club) => (leagueTeamIds.has(club.id) ? { ...club, classification: next } : club)),
      links,
    );
  }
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
