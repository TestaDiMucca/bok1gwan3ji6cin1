import { defaultMeasurements, fillPortraitDefaults } from '#server/management/portraits';
import { randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { generateDraftPlayer } from '#server/seeding/players/roster';
import { inTransaction } from '#server/storage/database';
import type {
  ManagedPlayer,
  PlayerDirectoryEntry,
  PlayerDraft,
  WorldSettings,
} from '#models/management';
import { conflict, invalid, missing, object } from '#server/management/errors';
import { validatePlayerProfile } from './rosters.ts';
import { previewNames, readWorld } from '#server/management/world/world';

const directory = `
  SELECT p.id,p.role,p.player,p.retired,t.id AS clubId,t.name AS clubName,d.league_id AS leagueId,NULL AS reserveName
  FROM roster_players p JOIN teams t ON t.id=p.team_id JOIN divisions d ON d.id=t.division_id
  UNION ALL SELECT p.id,p.role,p.player,0,NULL,NULL,p.league_id,l.name FROM unsigned_players p LEFT JOIN leagues l ON l.id=p.league_id
`;

export function listPlayers(
  db: DatabaseSync,
  query: string,
  offset: number,
  positions: readonly string[] = [],
  reserve?: string,
) {
  const results = db
    .prepare(
      `
    SELECT id,player ->> '$.name' AS name,coalesce(player ->> '$.position','P') AS position,retired,clubId,clubName,leagueId,reserveName
    FROM (${directory}) WHERE (instr(lower(player ->> '$.name'),lower(?))>0 OR ?='')
      AND (?='[]' OR coalesce(player ->> '$.position','P') IN (SELECT value FROM json_each(?)))
      AND (? IS NULL OR (clubId IS NULL AND leagueId=?))
    ORDER BY name COLLATE NOCASE,id LIMIT 51 OFFSET ?
  `,
    )
    .all(
      query,
      query,
      JSON.stringify(positions),
      JSON.stringify(positions),
      reserve ?? null,
      reserve ?? null,
      offset,
    );
  const entries: PlayerDirectoryEntry[] = results.slice(0, 50).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    position: String(row.position),
    retired: Boolean(row.retired),
    club: row.clubId
      ? { id: String(row.clubId), name: String(row.clubName), leagueId: String(row.leagueId) }
      : null,
    ...reserveLeague(row.leagueId, row.reserveName),
  }));
  return { entries, hasNext: results.length > entries.length };
}

export function unsignedPlayer(db: DatabaseSync, id: string): ManagedPlayer {
  const row = db
    .prepare(
      'SELECT p.*, l.name AS reserveName FROM unsigned_players p LEFT JOIN leagues l ON l.id=p.league_id WHERE p.id=?',
    )
    .get(id);
  if (!row) missing('Unsigned player not found.');
  return {
    id,
    role: row.role as ManagedPlayer['role'],
    slot: 0,
    revision: Number(row.revision),
    retired: false,
    profile: JSON.parse(String(row.player)),
    ...reserveLeague(row.league_id, row.reserveName),
  };
}

export function draftPlayer(db: DatabaseSync, input: unknown) {
  const body = object(input);
  const draft = newPlayerDraft(readWorld(db, true), playerRole(body.role));
  const { id, role } = draft;
  const profile = validatePlayerProfile(db, id, role, {
    ...draft.profile,
    firstName: named(body.firstName, draft.profile.firstName),
    lastName: named(body.lastName, draft.profile.lastName),
  });
  db.prepare('INSERT INTO unsigned_players(id,role,player) VALUES (?,?,?)').run(
    id,
    role,
    JSON.stringify(profile),
  );
  return unsignedPlayer(db, id);
}

function reserveLeague(id: unknown, name: unknown) {
  return typeof id === 'string' && typeof name === 'string' ? { reserveLeague: { id, name } } : {};
}

export function playerRole(role: unknown): ManagedPlayer['role'] {
  if (role !== 'pitcher' && role !== 'batter') invalid('Choose a player role.');
  return role;
}

export function newPlayerDraft(world: WorldSettings, role: ManagedPlayer['role']): PlayerDraft {
  const id = randomUUID();
  const seed = randomInt(0, 2 ** 32);
  const generated = generateDraftPlayer({ id, seed, role });
  const { firstName, lastName } = previewNames(world, seed, 'en-US')[0];
  const profile = {
    ...defaultMeasurements(id),
    ...generated,
    firstName,
    lastName,
    name: `${firstName} ${lastName}`,
    locale: 'en-US',
  };
  fillPortraitDefaults(id, profile);
  return { id, role, profile };
}

function named(field: unknown, fallback: unknown) {
  return typeof field === 'string' && field.trim() ? field : fallback;
}

export function saveUnsignedPlayer(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    const current = unsignedPlayer(db, id);
    if (current.revision !== row.revision) conflict();
    const profile = validatePlayerProfile(
      db,
      id,
      current.role,
      object(row.profile),
      current.profile,
    );
    db.prepare('UPDATE unsigned_players SET player=?,revision=revision+1 WHERE id=?').run(
      JSON.stringify(profile),
      id,
    );
    return unsignedPlayer(db, id);
  });
}

const biographyDefaults = { age: 27, bats: 'right' } as const;
const neutralRatings = {
  battingProfile: { contact: 0, power: 0, boxSetup: 1 },
  pitchingProfile: {
    whiff: 0,
    groundBallTendency: 0,
    command: 0,
    delivery: 0,
    pitchPace: 1,
    stretchPace: 1,
    stamina: 0,
  },
  fieldingProfile: { handling: 0, arm: 0, exchange: 0 },
  traits: { strength: 0, speed: 0, reads: 0, riskAppetite: 0, composure: 0 },
};

function fillBlank(profile: Record<string, unknown>, defaults: Record<string, unknown>) {
  let updated = false;
  for (const [key, value] of Object.entries(defaults)) {
    if (profile[key] == null || profile[key] === '') {
      profile[key] = value;
      updated = true;
    }
  }
  return updated;
}

export function backfillPlayerDefaults(db: DatabaseSync): number {
  return inTransaction(
    db,
    () => backfillTable(db, 'roster_players') + backfillTable(db, 'unsigned_players'),
  );
}

function backfillTable(db: DatabaseSync, table: 'roster_players' | 'unsigned_players') {
  const signed = table === 'roster_players';
  const rows = db
    .prepare(
      `SELECT id,role,player,${signed ? 'team_id' : 'NULL AS team_id'} FROM ${table}
    ${signed ? 'WHERE retired=0' : ''}`,
    )
    .all();
  const save = db.prepare(`UPDATE ${table} SET player=?,revision=revision+1 WHERE id=?`);
  const teams = new Set<string>();
  let count = 0;
  for (const row of rows) {
    const profile = object(JSON.parse(String(row.player)));
    const changed = fillBlank(profile, {
      ...biographyDefaults,
      ...defaultMeasurements(String(row.id)),
    });
    const artChanged = fillPortraitDefaults(String(row.id), profile);
    const ratings =
      row.role === 'pitcher' ? neutralRatings : { ...neutralRatings, pitchingProfile: undefined };
    const updated = Object.entries(ratings).map(([key, values]) => {
      if (!values) return false;
      const existing = object(profile[key] ?? {});
      profile[key] = existing;
      return fillBlank(existing, values);
    });
    if (!changed && !artChanged && !updated.some(Boolean)) continue;
    save.run(JSON.stringify(profile), row.id);
    if (row.team_id) teams.add(String(row.team_id));
    count++;
  }
  const bump = db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?');
  teams.forEach((id) => bump.run(id));
  return count;
}
