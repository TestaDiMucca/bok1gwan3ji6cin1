import { parkVenueTuning, parkTierForCapacity } from '#data/generation/park-venues';
import { generateWallHeights } from '#data/generation/park-wall-heights';
import { parkQuirkCatalog, type ParkQuirk, type ParkQuirkKey } from '#models/park-quirks';
import type { ParkGroundRule, ParkProposal, ParkTier, WorldPark } from '#models/park';
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import {
  conflict,
  invalid,
  missing,
  object,
  validateText,
} from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { readCity } from '../repository.ts';
import { generateParkLayout, generateParkSurface } from '#data/generation/park-layout';
import { parseParkLayout, parseParkSurface } from './layout-input.ts';
import type { ParkLayout, ParkSurfaceState } from '#models/park-layout';
import { parseWallHeights } from './wall-heights.ts';

type ParkRow = {
  id: string;
  cityId: string;
  name: string;
  capacity: number;
  tier: ParkTier;
  leftField: number;
  centerField: number;
  rightField: number;
  wallHeights: string;
  groundRules: string;
  quirks: string;
  layout: string | null;
  surface: string | null;
  condition: number | null;
  maintenanceYear: number | null;
  maintenanceEvidence: string | null;
  revision: number;
};

function hasParkLayout(db: DatabaseSync) {
  return db
    .prepare('PRAGMA table_info(world_parks)')
    .all()
    .some(({ name }) => name === 'layout');
}

function parkSelect(db: DatabaseSync) {
  const layout = hasParkLayout(db)
    ? 'layout,surface,condition,maintenance_year AS maintenanceYear,maintenance_evidence AS maintenanceEvidence'
    : 'NULL AS layout,NULL AS surface,NULL AS condition,NULL AS maintenanceYear,NULL AS maintenanceEvidence';
  return `
  SELECT id,city_id AS cityId,name,capacity,tier,left_field_feet AS leftField,
    center_field_feet AS centerField,right_field_feet AS rightField,wall_heights AS wallHeights,ground_rules AS groundRules,quirks,revision
  ,${layout} FROM world_parks`;
}

export function readParks(db: DatabaseSync, cityId: string, withTeams = true): WorldPark[] {
  const rows = db
    .prepare(`${parkSelect(db)} WHERE city_id=? ORDER BY name COLLATE NOCASE,id`)
    .all(cityId);
  return rows.map((row) => parkFromRow(db, row as unknown as ParkRow, withTeams));
}

export function readAllParks(db: DatabaseSync): WorldPark[] {
  return db
    .prepare('SELECT id FROM world_parks ORDER BY city_id,name COLLATE NOCASE,id')
    .all()
    .flatMap(({ id }) => {
      const park = readPark(db, String(id));
      return park ? [park] : [];
    });
}

export function readPark(db: DatabaseSync, id: string): WorldPark | undefined {
  const row = db.prepare(`${parkSelect(db)} WHERE id=?`).get(id) as ParkRow | undefined;
  return row && parkFromRow(db, row);
}

function parkFromRow(db: DatabaseSync, row: ParkRow, withTeams = true): WorldPark {
  const teams = withTeams
    ? db
        .prepare('SELECT id,name FROM teams WHERE park_id=? ORDER BY name COLLATE NOCASE,id')
        .all(row.id)
        .map(({ id, name }) => ({ id: String(id), name: String(name) }))
    : [];
  return {
    id: String(row.id),
    revision: Number(row.revision),
    cityId: String(row.cityId),
    name: String(row.name),
    capacity: Number(row.capacity),
    tier: row.tier,
    wallDistances: {
      leftField: Number(row.leftField),
      centerField: Number(row.centerField),
      rightField: Number(row.rightField),
    },
    wallHeights: JSON.parse(row.wallHeights),
    groundRules: JSON.parse(row.groundRules) as ParkGroundRule[],
    quirks: JSON.parse(row.quirks) as ParkQuirk[],
    ...(row.layout && { layout: JSON.parse(row.layout) as ParkLayout }),
    ...(row.surface && {
      surface: { type: row.surface as ParkSurfaceState['type'], condition: Number(row.condition) },
    }),
    ...(row.maintenanceYear != null && {
      maintenance: {
        year: Number(row.maintenanceYear),
        evidence: row.maintenanceEvidence ? JSON.parse(row.maintenanceEvidence) : null,
      },
    }),
    ...(withTeams && { teams }),
  };
}

export function readCityTeams(db: DatabaseSync, cityId: string) {
  return db
    .prepare(
      `SELECT t.id,t.name,t.park_id AS parkId,t.revision,t.logo_id AS logoId,
        t.primary_color AS primaryColor,t.secondary_color AS secondaryColor,
        l.id AS leagueId,l.name AS leagueName,l.logo_id AS leagueLogo,l.color AS leagueColor
       FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       WHERE t.city_id=? AND l.competition_kind='ordinary' ORDER BY t.name COLLATE NOCASE,t.id`,
    )
    .all(cityId)
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      parkId: row.parkId == null ? null : String(row.parkId),
      revision: Number(row.revision),
      logoId: row.logoId == null ? null : String(row.logoId),
      primaryColor: String(row.primaryColor),
      secondaryColor: String(row.secondaryColor),
      leagueId: String(row.leagueId),
      league: {
        id: String(row.leagueId),
        name: String(row.leagueName),
        logoId: row.leagueLogo == null ? null : String(row.leagueLogo),
        color: String(row.leagueColor),
      },
    }));
}

export function parkNameKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
}

export function parkInput(db: DatabaseSync, cityId: string, input: unknown) {
  const row = object(input);
  const city = readCity(db, cityId);
  if (!city) missing('City not found.');
  const capacity = row.capacity;
  if (
    typeof capacity !== 'number' ||
    !Number.isSafeInteger(capacity) ||
    capacity < parkVenueTuning.capacity.minimum ||
    capacity > parkVenueTuning.capacity.cityMaximum[city.tier]
  )
    invalid(
      `Capacity must be between ${parkVenueTuning.capacity.minimum} and ${parkVenueTuning.capacity.cityMaximum[city.tier]} for this city.`,
    );
  const tier = parkTierForCapacity(capacity);
  const wallDistances = object(row.wallDistances);
  const distance = (key: 'leftField' | 'centerField' | 'rightField') => {
    const value = wallDistances[key];
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < parkVenueTuning.wallDistanceBounds.minimumFeet ||
      value > parkVenueTuning.wallDistanceBounds.maximumFeet
    )
      invalid('Wall distances must be whole numbers from 250 to 500 feet.');
    return value;
  };
  const parsedQuirks = parseQuirks(row.quirks, tier);
  const lumpy = parsedQuirks.some((quirk) => quirk.key === 'lumpyGrass');
  const quirks = parsedQuirks.filter((quirk) => quirk.key !== 'lumpyGrass');
  return {
    name: validateText(row.name, 'park name'),
    capacity,
    tier,
    leftField: distance('leftField'),
    centerField: distance('centerField'),
    rightField: distance('rightField'),
    wallHeights: parseWallHeights(row.wallHeights),
    groundRules: parseGroundRules(row.groundRules),
    quirks,
    layout: parseParkLayout(row.layout),
    surface:
      parseParkSurface(row.surface) ??
      (lumpy ? { type: 'grass' as const, condition: 65 } : undefined),
  };
}

function parseGroundRules(input: unknown): ParkGroundRule[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 8) invalid('Choose up to eight ground rules.');
  const rules = input.map((value) => {
    const row = object(value);
    const { from, to, award } = row;
    if (
      typeof from !== 'number' ||
      typeof to !== 'number' ||
      !Number.isFinite(from + to) ||
      from < -45 ||
      to > 45 ||
      from >= to ||
      (award !== 0 && award !== 2)
    )
      invalid('Ground rules require a valid wall section and a supported award.');
    return { name: validateText(row.name, 'ground rule name'), from, to, award: award as 0 | 2 };
  });
  const sorted = [...rules].sort((a, b) => a.from - b.from);
  if (sorted.some((rule, index) => index > 0 && rule.from < sorted[index - 1].to))
    invalid('Ground rule wall sections cannot overlap.');
  return rules;
}

function parseQuirks(input: unknown, tier: ParkTier): ParkQuirk[] {
  if (!Array.isArray(input) || input.length > parkQuirkCatalog.length)
    invalid('Choose valid park quirks.');
  const seen = new Set<ParkQuirkKey>();
  return input.map((value) => {
    const row = object(value);
    const definition = parkQuirkCatalog.find((item) => item.key === row.key);
    if (
      !definition ||
      (definition.eligibleTiers && !definition.eligibleTiers.includes(tier)) ||
      seen.has(definition.key) ||
      typeof row.strength !== 'number' ||
      !Number.isFinite(row.strength) ||
      row.strength < definition.strength[0] ||
      row.strength > definition.strength[1]
    )
      invalid('Choose valid park quirks and strengths.');
    seen.add(definition.key);
    return { key: definition.key, strength: row.strength };
  });
}

function insertPark(
  db: DatabaseSync,
  cityId: string,
  value: ReturnType<typeof parkInput>,
  id: string = randomUUID(),
) {
  const world = String(
    db.prepare('SELECT world_id FROM world_identity WHERE id=1').get()?.world_id ?? 'default',
  );
  const heights = value.wallHeights ?? generateWallHeights(world, id);
  db.prepare(
    `INSERT INTO world_parks(id,city_id,name,capacity,tier,left_field_feet,center_field_feet,right_field_feet,quirks,wall_heights,ground_rules)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    cityId,
    value.name,
    value.capacity,
    value.tier,
    value.leftField,
    value.centerField,
    value.rightField,
    JSON.stringify(value.quirks),
    JSON.stringify(heights),
    JSON.stringify(value.groundRules),
  );
  if (hasParkLayout(db)) {
    const layout =
      value.layout ??
      generateParkLayout(world + '/' + id, value.tier, undefined, {
        leftField: value.leftField,
        centerField: value.centerField,
        rightField: value.rightField,
      });
    const surface = value.surface ?? generateParkSurface(layout);
    db.prepare(
      'UPDATE world_parks SET layout=?,surface=?,condition=?,maintenance_year=? WHERE id=?',
    ).run(
      JSON.stringify(layout),
      surface.type,
      surface.condition,
      Number(new Intl.DateTimeFormat('en', { year: 'numeric' }).format(Date.now())),
      id,
    );
  }
  return id;
}

export function createPark(db: DatabaseSync, cityId: string, input: unknown): WorldPark {
  return inTransaction(db, () => {
    const value = parkInput(db, cityId, input);
    return readPark(db, insertPark(db, cityId, value))!;
  });
}

export function savePark(
  db: DatabaseSync,
  cityId: string,
  parkId: string,
  input: unknown,
): WorldPark {
  return inTransaction(db, () => {
    const previous = readPark(db, parkId);
    if (!previous || previous.cityId !== cityId) missing('Park not found in this city.');
    const row = object(input);
    const value = parkInput(db, cityId, row);
    if (
      !db
        .prepare(
          `UPDATE world_parks SET name=?,capacity=?,tier=?,left_field_feet=?,center_field_feet=?,
           right_field_feet=?,quirks=?,wall_heights=?,ground_rules=?,revision=revision+1 WHERE id=? AND city_id=? AND revision=?`,
        )
        .run(
          value.name,
          value.capacity,
          value.tier,
          value.leftField,
          value.centerField,
          value.rightField,
          JSON.stringify(value.quirks),
          JSON.stringify(value.wallHeights ?? previous.wallHeights),
          JSON.stringify(
            row.groundRules === undefined ? (previous.groundRules ?? []) : value.groundRules,
          ),
          parkId,
          cityId,
          Number(row.revision),
        ).changes
    )
      conflict();
    if (hasParkLayout(db)) {
      const layout = value.layout ?? previous.layout;
      const surface = value.surface ?? previous.surface;
      if (layout && surface)
        db.prepare('UPDATE world_parks SET layout=?,surface=?,condition=? WHERE id=?').run(
          JSON.stringify(layout),
          surface.type,
          surface.condition,
          parkId,
        );
    }
    return readPark(db, parkId)!;
  });
}

export function deletePark(
  db: DatabaseSync,
  cityId: string,
  parkId: string,
  revision: number,
): void {
  inTransaction(db, () => {
    const park = readPark(db, parkId);
    if (!park || park.cityId !== cityId) missing('Park not found in this city.');
    if (db.prepare('SELECT 1 FROM teams WHERE park_id=? LIMIT 1').get(parkId))
      conflict('Reassign the teams using this park before deleting it.');
    if (
      !db
        .prepare('DELETE FROM world_parks WHERE id=? AND city_id=? AND revision=?')
        .run(parkId, cityId, revision).changes
    )
      conflict();
  });
}

export function assignTeamToPark(
  db: DatabaseSync,
  cityId: string,
  parkId: string,
  input: unknown,
): void {
  inTransaction(db, () => {
    const row = object(input);
    const park = readPark(db, parkId);
    if (!park || park.cityId !== cityId) missing('Park not found in this city.');
    const teamId = validateText(row.teamId, 'team');
    const updated = db
      .prepare(
        `UPDATE teams SET park_id=?,revision=revision+1
         WHERE id=? AND city_id=? AND revision=?`,
      )
      .run(parkId, teamId, cityId, Number(row.revision));
    if (!updated.changes) conflict('The team changed or no longer belongs to this city.');
  });
}

export function parkForTeam(
  db: DatabaseSync,
  cityId: string,
  requestedName: string,
  preferredTier: ParkTier,
  newId: string,
  selectedParkId?: string | null,
  proposal?: ParkProposal,
  selectedParkRevision?: number,
): WorldPark {
  if (selectedParkId) return selectedTeamPark(db, cityId, selectedParkId, selectedParkRevision);
  const selected = reusableTeamPark(db, cityId, requestedName, preferredTier);
  if (selected) return selected;
  return createTeamPark(db, cityId, requestedName, preferredTier, newId, proposal);
}

function selectedTeamPark(db: DatabaseSync, cityId: string, parkId: string, revision?: number) {
  const park = readPark(db, parkId);
  if (!park || park.cityId !== cityId) conflict('Choose a park in the team’s city.');
  if (revision !== undefined && park.revision !== revision)
    conflict('The selected park changed. Refresh the setup choices.');
  return park;
}

function reusableTeamPark(
  db: DatabaseSync,
  cityId: string,
  requestedName: string,
  preferredTier: ParkTier,
) {
  const parks = readParks(db, cityId, false);
  const nameKey = parkNameKey(requestedName);
  return (
    parks.find((park) => parkNameKey(park.name) === nameKey) ??
    parks.find((park) => park.tier === preferredTier) ??
    parks[0]
  );
}

function createTeamPark(
  db: DatabaseSync,
  cityId: string,
  requestedName: string,
  preferredTier: ParkTier,
  teamId: string,
  proposal?: ParkProposal,
): WorldPark {
  const city = readCity(db, cityId);
  if (!city) missing('Choose a valid city for the team.');
  const tierCapacity = {
    moon: parkVenueTuning.capacity.walls.moon - 1,
    earth: parkVenueTuning.capacity.walls.moon,
    sun: parkVenueTuning.capacity.walls.earth,
  }[preferredTier];
  const defaultCapacity = Math.min(
    parkVenueTuning.capacity.cityMaximum[city.tier],
    Math.max(
      parkVenueTuning.capacity.minimum,
      parkVenueTuning.capacity.defaults[city.tier],
      tierCapacity,
    ),
  );
  const capacity = proposal?.capacity ?? defaultCapacity;
  const wallDistances = proposal?.wallDistances ?? parkVenueTuning.neutralWalls;
  const value = parkInput(db, cityId, {
    name: validateText(requestedName || `${city.name} Ballpark`, 'park name'),
    capacity,
    wallDistances,
    wallHeights: proposal?.wallHeights,
    groundRules: proposal?.groundRules,
    layout: proposal?.layout,
    surface: proposal?.surface,
    quirks: proposal?.quirks ?? [],
  });
  if (proposal && proposal.tier !== value.tier)
    invalid('The park proposal tier does not match its capacity.');
  return readPark(db, insertPark(db, cityId, value, `team-park:${cityId}:${teamId}`))!;
}

export function findParkForTeam(
  db: DatabaseSync,
  cityId: string,
  preferredTier: ParkTier,
): WorldPark | undefined {
  const parks = readParks(db, cityId, false);
  return parks.find((park) => park.tier === preferredTier) ?? parks[0];
}
