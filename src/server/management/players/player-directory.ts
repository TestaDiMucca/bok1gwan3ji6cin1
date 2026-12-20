import type { LeagueClass } from '#models/league/classification';
import { initializePlayerCivicFavorites } from '#server/civic/player-favorites';
import { initializeReadiness } from '#server/players/readiness/repository';
import { fillHometown, hometownPool } from '#server/cities/player-hometown';
import { fillInterests } from '#server/players/interests';
import { playerQuirkTuning, type PlayerQuirkTuning } from '#data/differentiation/quirk-tuning';
import { fillGeneratedQuirks } from './quirks/backfill.ts';
import { defaultMeasurements, fillPortraitDefaults } from '#server/management/portraits';
import type { DatabaseSync } from 'node:sqlite';
import {
  generatePlayerDraft,
  writeRerolledAbilities,
  writeRerolledPlayer,
} from '#server/management/players/generation/player-draft';
import { inTransaction } from '#server/storage/database';
import { refreshPlayerDirectoryKeys } from '#server/players/directory-index';
import type {
  ManagedPlayer,
  PlayerDirectoryEntry,
  PlayerDraft,
  WorldSettings,
} from '#models/management';
import { conflict, invalid, missing, object } from '#server/management/errors';
import { validatePlayerProfile } from './rosters.ts';
import { readWorldSettings } from '#server/management/world/world';

const directory = `SELECT p.id,p.role,p.player,p.retired,t.id AS clubId,t.name AS clubName,d.league_id AS leagueId
  FROM players p LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
  LEFT JOIN teams t ON t.id=m.team_id LEFT JOIN divisions d ON d.id=t.division_id`;

export function listPlayers(
  db: DatabaseSync,
  query: string,
  offset: number,
  positions: readonly string[] = [],
  unsignedOnly = false,
  teamId = '',
) {
  const results = db
    .prepare(
      `SELECT id,player ->> '$.name' AS name,player ->> '$.firstName' AS firstName,
    player ->> '$.lastName' AS lastName,player ->> '$.nickname' AS nickname,player -> '$.quirks' AS quirks,
    coalesce(player ->> '$.position','P') AS position,retired,clubId,clubName,leagueId
    FROM (${directory}) WHERE (instr(lower(player ->> '$.name'),lower(?))>0 OR ?='')
    AND (?='[]' OR coalesce(player ->> '$.position','P') IN (SELECT value FROM json_each(?)))
    AND (?=0 OR (clubId IS NULL AND retired=0))
    AND (?='' OR clubId=?) ORDER BY name COLLATE NOCASE,id LIMIT 51 OFFSET ?`,
    )
    .all(
      query,
      query,
      JSON.stringify(positions),
      JSON.stringify(positions),
      Number(unsignedOnly),
      teamId,
      teamId,
      offset,
    );
  const entries: PlayerDirectoryEntry[] = results.slice(0, 50).map((row) => ({
    quirks: row.quirks ? JSON.parse(String(row.quirks)) : [],
    id: String(row.id),
    name: String(row.name),
    firstName: row.firstName ? String(row.firstName) : undefined,
    lastName: row.lastName ? String(row.lastName) : undefined,
    nickname: row.nickname ? String(row.nickname) : undefined,
    position: String(row.position),
    retired: Boolean(row.retired),
    club: row.clubId
      ? { id: String(row.clubId), name: String(row.clubName), leagueId: String(row.leagueId) }
      : null,
  }));
  return { entries, hasNext: results.length > entries.length };
}

export function unsignedPlayer(db: DatabaseSync, id: string): ManagedPlayer {
  const row = db
    .prepare(
      `SELECT p.* FROM players p WHERE p.id=? AND NOT EXISTS
    (SELECT 1 FROM player_memberships m WHERE m.player_id=p.id AND m.ended_at IS NULL)`,
    )
    .get(id);
  if (!row) missing('Unsigned player not found.');
  return {
    id,
    role: row.role as ManagedPlayer['role'],
    slot: 0,
    revision: Number(row.revision),
    retired: Boolean(row.retired),
    profile: JSON.parse(String(row.player)),
  };
}

export function draftPlayer(db: DatabaseSync, input: unknown, competition?: LeagueClass) {
  const body = object(input);
  const draft = newPlayerDraft(readWorldSettings(db, true), playerRole(body.role), db);
  const { id, role } = draft;
  const profile = validatePlayerProfile(db, id, role, {
    ...draft.profile,
    firstName: named(body.firstName, draft.profile.firstName),
    lastName: named(body.lastName, draft.profile.lastName),
  });
  db.prepare('INSERT INTO players(id,role,player) VALUES (?,?,?)').run(
    id,
    role,
    JSON.stringify(profile),
  );
  refreshPlayerDirectoryKeys(db, id, role, profile);
  initializePlayerCivicFavorites(db, [id]);
  initializeReadiness(db, id, competition);
  return unsignedPlayer(db, id);
}

export function playerRole(role: unknown): ManagedPlayer['role'] {
  if (role !== 'pitcher' && role !== 'batter') invalid('Choose a player role.');
  return role;
}

export function newPlayerDraft(
  world: WorldSettings,
  role: ManagedPlayer['role'],
  db?: DatabaseSync,
): PlayerDraft {
  return generatePlayerDraft(world, role, db);
}

function named(field: unknown, fallback: unknown) {
  return typeof field === 'string' && field.trim() ? field : fallback;
}

export function saveUnsignedPlayer(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    const current = unsignedPlayer(db, id);
    if (current.revision !== row.revision) conflict();
    if (current.retired) conflict('This player has retired.');
    const profile = validatePlayerProfile(
      db,
      id,
      current.role,
      object(row.profile),
      current.profile,
    );
    db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=?').run(
      JSON.stringify(profile),
      id,
    );
    refreshPlayerDirectoryKeys(db, id, current.role, profile);
    return unsignedPlayer(db, id);
  });
}

export function rerollUnsignedPlayer(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    const player = unsignedPlayer(db, id);
    if (player.revision !== row.revision) conflict();
    writeRerolledPlayer(db, player);
    return unsignedPlayer(db, id);
  });
}

export function retireUnsignedPlayer(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    const player = unsignedPlayer(db, id);
    if (player.revision !== row.revision || player.retired) conflict();
    db.prepare('UPDATE players SET retired=1,revision=revision+1 WHERE id=?').run(id);
  });
}

export function rerollUnsignedPlayerAbilities(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    const player = unsignedPlayer(db, id);
    if (player.revision !== row.revision) conflict();
    writeRerolledAbilities(db, player);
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

export function backfillPlayerDefaults(
  db: DatabaseSync,
  tuning: PlayerQuirkTuning = playerQuirkTuning,
): number {
  return inTransaction(db, () => backfillProfiles(db, tuning));
}

function backfillProfiles(db: DatabaseSync, tuning: PlayerQuirkTuning) {
  const rows = db
    .prepare(
      `SELECT p.id,p.role,p.player,m.team_id FROM players p
    LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL WHERE p.retired=0`,
    )
    .all();
  const save = db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=?');
  const teams = new Set<string>();
  let count = 0;
  const cities = hometownPool(db);
  for (const row of rows) {
    const profile = object(JSON.parse(String(row.player)));
    const changed = fillBlank(profile, {
      ...biographyDefaults,
      ...defaultMeasurements(String(row.id)),
    });
    const quirksChanged = fillGeneratedQuirks(
      profile,
      String(row.id),
      playerRole(row.role),
      tuning,
    );
    const hometownChanged = fillHometown(profile, String(row.id), cities);
    const interestsChanged = fillInterests(db, String(row.id), profile);
    const artChanged = fillPortraitDefaults(String(row.id), profile);
    const ratings =
      row.role === 'pitcher' ? neutralRatings : { ...neutralRatings, pitchingProfile: undefined };
    const updated = Object.entries(ratings).map(([key, values]) => {
      if (!values) return false;
      const existing = object(profile[key] ?? {});
      profile[key] = existing;
      return fillBlank(existing, values);
    });
    if (
      !changed &&
      !artChanged &&
      !quirksChanged &&
      !interestsChanged &&
      !hometownChanged &&
      !updated.some(Boolean)
    )
      continue;
    save.run(JSON.stringify(profile), row.id);
    if (row.team_id) teams.add(String(row.team_id));
    count++;
  }
  const bump = db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?');
  teams.forEach((id) => bump.run(id));
  return count;
}
