import { expect, it } from 'vitest';
import { deleteCity, ensureCity } from '#server/application/management/world/world';
import { initializeLeague } from '#server/baseball/league/repository';
import { applyMigrations, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { readCity } from '#server/world/cities/repository';
import { readPublicCityClubs } from '#server/world/cities/clubs';
import { parkDetail } from './detail.ts';
import {
  resetCurrentSeasons,
  reseedLeagues,
} from '#server/application/management/world/world-maintenance';
import {
  deletePark,
  createPark,
  readCityTeams,
  readParks,
  savePark,
  assignTeamToPark,
  parkForTeam,
} from './repository.ts';
import { DatabaseSync } from 'node:sqlite';

it('shows ordinary clubs with league identity and hides farm clubs from park lists', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 8721, preset: 'short' });
  const link = db
    .prepare(
      `SELECT f.parent_team_id AS parent,f.farm_team_id AS farm,t.city_id AS city,t.park_id AS park
       FROM club_farm_links f JOIN teams t ON t.id=f.parent_team_id
       WHERE f.active=1 AND t.city_id IS NOT NULL AND t.park_id IS NOT NULL LIMIT 1`,
    )
    .get()!;
  const city = String(link.city);
  const park = String(link.park);
  db.prepare('UPDATE teams SET city_id=?,park_id=? WHERE id=?').run(city, park, link.farm);
  const detail = parkDetail(db, park)!;
  expect(detail.teams).toContainEqual(
    expect.objectContaining({
      id: link.parent,
      league: expect.objectContaining({ id: expect.any(String) }),
    }),
  );
  expect(detail.teams.map(({ id }) => id)).not.toContain(link.farm);
  expect(detail.park.teams).toBeUndefined();
  expect(readPublicCityClubs(db, city).map(({ id }) => id)).not.toContain(link.farm);
  expect(readCityTeams(db, city).map(({ id }) => id)).not.toContain(link.farm);
});

it('preserves city parks through season reset and roster reseeding', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 8721, preset: 'short' });
  const parks = db.prepare('SELECT * FROM world_parks ORDER BY id').all();
  expect(parks.length).toBeGreaterThan(0);
  resetCurrentSeasons(db, 100);
  expect(db.prepare('SELECT * FROM world_parks ORDER BY id').all()).toEqual(parks);
  reseedLeagues(db, 8721, 'short');
  const retained = db.prepare('SELECT * FROM world_parks WHERE id=?');
  for (const park of parks) expect(retained.get(park.id)).toEqual(park);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(db.prepare('SELECT 1 FROM teams WHERE park_id IS NULL LIMIT 1').get()).toBeUndefined();
});

it('migrates same-city legacy names conservatively and removes the team park-name column', () => {
  using db = new DatabaseSync(':memory:');
  const parkMigration = migrations.findIndex(
    (step) => typeof step === 'function' && step.name === 'migrateWorldParks',
  );
  applyMigrations(db, migrations.slice(0, parkMigration));
  const firstCity = ensureCity(db, 'Legacy Bay');
  const secondCity = ensureCity(db, 'Other Bay');
  db.exec(`
    INSERT INTO leagues(id,name) VALUES ('legacy','Legacy');
    INSERT INTO divisions(id,league_id,name,ordinal) VALUES ('legacy-div','legacy','Legacy',1);
  `);
  const insert = db.prepare(
    `INSERT INTO teams(id,division_id,ordinal,name,location,abbreviation,park,style,city_id)
     VALUES(?, 'legacy-div', ?, ?, 'Legacy Bay', ?, ?, 'balanced', ?)`,
  );
  insert.run('one', 1, 'One', 'ONE', 'Old   Field', firstCity);
  insert.run('two', 2, 'Two', 'TWO', 'old field', firstCity);
  insert.run('three', 3, 'Three', 'THR', 'Old Field', secondCity);
  insert.run('orphan', 4, 'Orphan', 'ORP', 'Unknown Field', null);
  insert.run('distinct', 5, 'Distinct', 'DST', 'Other Field', firstCity);

  applyMigrations(db);

  const assigned = new Map(
    db
      .prepare('SELECT id,park_id AS parkId FROM teams')
      .all()
      .map((row) => [String(row.id), row.parkId as string | null]),
  );
  expect(assigned.get('one')).toBe(assigned.get('two'));
  expect(assigned.get('three')).not.toBe(assigned.get('one'));
  expect(assigned.get('distinct')).not.toBe(assigned.get('one'));
  expect(assigned.get('orphan')).toBeNull();
  expect(
    db
      .prepare('PRAGMA table_info(teams)')
      .all()
      .map(({ name }) => name),
  ).not.toContain('park');
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('reuses a suitable venue and retains unassigned parks until explicit deletion', () => {
  using db = openLeagueDatabase();
  const cityId = ensureCity(db, 'Park Ownership Bay');
  const park = createPark(db, cityId, {
    name: 'Community Park',
    capacity: 1000,
    wallDistances: { leftField: 330, centerField: 400, rightField: 330 },
    quirks: [],
  });
  expect(parkForTeam(db, cityId, 'Another Name', 'sun', 'new-team').id).toBe(park.id);
  expect(readParks(db, cityId)).toHaveLength(1);
  expect(() => deleteCity(db, cityId, 0)).toThrow('parks');
  expect(() => deletePark(db, cityId, park.id, park.revision + 1)).toThrow('changed');
  expect(readParks(db, cityId)).toHaveLength(1);
  deletePark(db, cityId, park.id, park.revision);
  deleteCity(db, cityId, readCity(db, cityId)!.revision);
});

it('accepts Event venue only for Sun-tier parks', () => {
  using db = openLeagueDatabase();
  const cityId = ensureCity(db, 'Event Venue Bay');
  const eventVenue = [{ key: 'eventVenue', strength: 0.75 }];
  const walls = { leftField: 330, centerField: 400, rightField: 330 };

  expect(() =>
    createPark(db, cityId, {
      name: 'Too Small for Events',
      capacity: 16_000,
      wallDistances: walls,
      quirks: eventVenue,
    }),
  ).toThrow('Choose valid park quirks and strengths.');
  expect(
    createPark(db, cityId, {
      name: 'Event Venue Park',
      capacity: 30_000,
      wallDistances: walls,
      quirks: eventVenue,
    }).quirks,
  ).toEqual(eventVenue);
});

it('rejects stale edits, cross-city assignments, and deleting an assigned park', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 8721, preset: 'short' });
  const team = db.prepare('SELECT id,city_id AS cityId FROM teams ORDER BY id LIMIT 1').get()!;
  const cityId = String(team.cityId);
  const existingTeam = readCityTeams(db, cityId)[0];
  const originalParkId = existingTeam.parkId;
  if (!originalParkId) throw new Error('The initialized team must have a park.');
  const park = createPark(db, cityId, {
    name: 'Riverside Grounds',
    capacity: 1000,
    wallDistances: { leftField: 330, centerField: 400, rightField: 330 },
    quirks: [],
  });
  const updated = savePark(db, cityId, park.id, {
    revision: park.revision,
    name: park.name,
    capacity: 1000,
    wallDistances: park.wallDistances,
    quirks: [],
  });
  expect(updated.revision).toBe(park.revision + 1);
  expect(updated.wallHeights).toEqual(park.wallHeights);
  const heights = { leftField: 7, centerField: 15, rightField: 9 };
  const edited = savePark(db, cityId, park.id, { ...updated, wallHeights: heights });
  expect(edited.wallHeights).toEqual(heights);
  expect(() =>
    savePark(db, cityId, park.id, {
      ...edited,
      wallHeights: { ...heights, leftField: -1 },
    }),
  ).toThrow('Wall heights');
  expect(() =>
    savePark(db, cityId, park.id, {
      revision: park.revision,
      name: park.name,
      capacity: 1000,
      wallDistances: park.wallDistances,
      quirks: [],
    }),
  ).toThrow('changed');
  const otherCityId = ensureCity(db, 'Faraway');
  expect(() =>
    assignTeamToPark(db, otherCityId, park.id, {
      teamId: existingTeam.id,
      revision: existingTeam.revision,
    }),
  ).toThrow();
  assignTeamToPark(db, cityId, park.id, {
    teamId: existingTeam.id,
    revision: existingTeam.revision,
  });
  expect(() => deletePark(db, cityId, park.id, edited.revision)).toThrow('Reassign the teams');
  const reassigned = readCityTeams(db, cityId).find(({ id }) => id === existingTeam.id)!;
  assignTeamToPark(db, cityId, originalParkId, {
    teamId: existingTeam.id,
    revision: reassigned.revision,
  });
  deletePark(db, cityId, park.id, edited.revision);
  expect(readParks(db, cityId).some(({ id }) => id === park.id)).toBe(false);
  expect(readParks(db, cityId).find(({ id }) => id === originalParkId)?.teams).toContainEqual({
    id: existingTeam.id,
    name: existingTeam.name,
  });
});

it('persists named wall zones and rejects overlapping or unsupported awards', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 8721, preset: 'short' });
  const team = db.prepare('SELECT city_id AS cityId FROM teams ORDER BY id LIMIT 1').get()!;
  const cityId = String(team.cityId);
  const park = createPark(db, cityId, {
    name: 'Boundary Park',
    capacity: 1000,
    wallDistances: { leftField: 330, centerField: 400, rightField: 330 },
    quirks: [],
    groundRules: [{ name: 'Left corner', from: -45, to: -30, award: 2 }],
  });
  expect(readParks(db, cityId).find(({ id }) => id === park.id)?.groundRules).toEqual(
    park.groundRules,
  );
  expect(() =>
    savePark(db, cityId, park.id, {
      ...park,
      groundRules: [...park.groundRules!, { name: 'Overlap', from: -35, to: -20, award: 2 }],
    }),
  ).toThrow('overlap');
  expect(() =>
    savePark(db, cityId, park.id, {
      ...park,
      groundRules: [{ name: 'Invalid', from: 0, to: 10, award: 4 }],
    }),
  ).toThrow('supported award');
  const live = { name: 'Live section', from: -30, to: 0, award: 0 as const };
  savePark(db, cityId, park.id, { ...park, groundRules: [...park.groundRules!, live] });
  expect(readParks(db, cityId).find(({ id }) => id === park.id)?.groundRules).toContainEqual(live);
});
