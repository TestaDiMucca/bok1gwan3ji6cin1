import {
  defaultMeasurements,
  fillPortraitDefaults,
  portraitLocale,
  validatedArtwork,
} from '#server/management/portraits';
import { randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ManagedPlayer } from '#models/management';
import type { Position } from '#models/exhibition';
import { inTransaction } from '#server/storage/database';
import { generateDraftPlayer } from '#server/seeding/players/roster';
import { managedTeam } from '#server/management/leagues/clubs';
import { conflict, invalid, missing, object, validateText } from '#server/management/errors';
import { previewNames, readCity, readWorld } from '#server/management/world/world';

const positions = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
const playerQuery = 'SELECT id,role,slot,player,revision,retired FROM roster_players';

function playerRow(row: Record<string, unknown>): ManagedPlayer {
  return {
    id: String(row.id),
    role: row.role as ManagedPlayer['role'],
    slot: Number(row.slot),
    profile: JSON.parse(String(row.player)),
    revision: Number(row.revision),
    retired: Boolean(row.retired),
  };
}

export function managedPlayers(db: DatabaseSync, team: string) {
  managedTeam(db, team);
  return db
    .prepare(`${playerQuery} WHERE team_id=? ORDER BY retired, role, slot`)
    .all(team)
    .map(playerRow);
}

export function managedPlayer(db: DatabaseSync, team: string, id: string) {
  const row = db.prepare(`${playerQuery} WHERE team_id=? AND id=?`).get(team, id);
  if (!row) missing('Player not found on this club.');
  return playerRow(row);
}

const profileRatings = {
  battingProfile: { contact: [-1, 1], power: [-1, 1], boxSetup: [1, 1.25] },
  pitchingProfile: {
    whiff: [-1, 1],
    groundBallTendency: [-1, 1],
    command: [-1, 1],
    delivery: [-1, 1],
    pitchPace: [1, 2],
    stretchPace: [1, 1.2],
    stamina: [-1, 1],
  },
  fieldingProfile: { handling: [-1, 1], arm: [-1, 1], exchange: [-1, 1] },
  traits: {
    strength: [-1, 1],
    speed: [-1, 1],
    reads: [-1, 1],
    riskAppetite: [-1, 1],
    composure: [-1, 1],
  },
} as const;

function option(value: unknown, allowed: readonly string[], field: string): string {
  if (typeof value !== 'string' || !allowed.includes(value)) invalid(`Choose a valid ${field}.`);
  return value;
}

function numeric(value: unknown, field: string, low: number, high: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high)
    invalid(`${field} must be between ${low} and ${high}.`);
  return value;
}

function playerIdentity(db: DatabaseSync, input: Record<string, unknown>) {
  const firstName = validateText(input.firstName, 'first name');
  const lastName = validateText(input.lastName, 'last name');
  const hometown = input.hometown ? validateText(input.hometown, 'hometown') : undefined;
  if (hometown && !readCity(db, hometown)) invalid('Choose a city for the hometown.');
  return {
    firstName,
    lastName,
    name: `${firstName} ${lastName}`,
    hometown,
    nickname: input.nickname ? validateText(input.nickname, 'nickname') : undefined,
    hobbies: input.hobbies ? validateText(input.hobbies, 'hobbies', 500) : undefined,
    age: input.age == null ? undefined : numeric(input.age, 'Age', 16, 65),
    height: input.height == null ? undefined : numeric(input.height, 'Height in cm', 100, 250),
    weight: input.weight == null ? undefined : numeric(input.weight, 'Weight in kg', 40, 200),
    bats:
      input.bats == null
        ? undefined
        : option(input.bats, ['left', 'right', 'switch'], 'batting hand'),
    throws: option(input.throws, ['left', 'right'], 'throwing hand'),
  };
}

function ratings(input: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(profileRatings).flatMap(([profile, fields]) => {
      if (input[profile] == null) return [];
      const supplied = object(input[profile]);
      return [
        [
          profile,
          Object.fromEntries(
            Object.entries(fields).flatMap(([field, [low, high]]) =>
              supplied[field] == null ? [] : [[field, numeric(supplied[field], field, low, high)]],
            ),
          ),
        ],
      ];
    }),
  );
}

function repertoire(input: unknown) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 4)
    invalid('Give a pitcher one to four pitches.');
  const pitches = input.map((value) => {
    const pitch = object(value);
    return {
      kind: option(pitch.kind, ['fastball', 'curveball', 'slider', 'changeup'], 'pitch'),
      velocity: numeric(pitch.velocity, 'Pitch velocity', 45, 105),
    };
  });
  const fastball = pitches[0];
  if (
    fastball.kind !== 'fastball' ||
    new Set(pitches.map(({ kind }) => kind)).size !== pitches.length ||
    pitches.slice(1).some(({ velocity }) => velocity >= fastball.velocity)
  )
    invalid('Start with a fastball and give each slower pitch a distinct type.');
  return pitches;
}

function defense(input: Record<string, unknown>) {
  const secondary = input.secondaryPositions ?? input.trainedPositions ?? [];
  if (!Array.isArray(secondary)) invalid('Choose valid secondary positions.');
  const position = option(input.position, positions, 'position');
  const assignments = secondary.map((value) => option(value, positions, 'secondary position'));
  if (assignments.includes(position) || new Set(assignments).size !== assignments.length)
    invalid('Use distinct primary and secondary positions.');
  return {
    position,
    secondaryPositions: assignments,
    ...(position === 'DH' && { trainedPositions: assignments }),
    bats: option(input.bats, ['left', 'right', 'switch'], 'batting hand'),
  };
}

export function validatePlayerProfile(
  db: DatabaseSync,
  id: string,
  role: ManagedPlayer['role'],
  profile: Record<string, unknown>,
  previous: Record<string, unknown> = {},
) {
  const stamina =
    previous.pitchingProfile == null ? undefined : object(previous.pitchingProfile).stamina;
  const attributes =
    stamina == null
      ? profile
      : { ...profile, pitchingProfile: { stamina, ...object(profile.pitchingProfile ?? {}) } };
  return {
    id,
    ...playerIdentity(db, profile),
    ...ratings(attributes),
    locale: portraitLocale(id, previous.locale ?? profile.locale),
    portrait: validatedArtwork(db, profile.portrait, previous.portrait),
    ...(role === 'pitcher' ? { repertoire: repertoire(profile.repertoire) } : defense(profile)),
  };
}

export function savePlayer(db: DatabaseSync, team: string, id: string, input: unknown) {
  const row = object(input);
  const profile = object(row.profile);
  return inTransaction(db, () => {
    const player = managedPlayer(db, team, id);
    if (player.revision !== row.revision) conflict();
    if (player.retired) conflict('This player has retired.');
    const edited = validatePlayerProfile(db, id, player.role, profile, player.profile);
    db.prepare('UPDATE roster_players SET player=?,revision=revision+1 WHERE id=?').run(
      JSON.stringify(edited),
      id,
    );
    validateActiveRoster(db, team);
    bumpRoster(db, team);
    return managedPlayer(db, team, id);
  });
}

export function validateActiveRoster(db: DatabaseSync, team: string) {
  const active = managedPlayers(db, team).filter(({ retired }) => !retired);
  const lineup = active.filter(({ role, slot }) => role === 'batter' && slot <= 9);
  const rotation = active.filter(({ role, slot }) => role === 'pitcher' && slot <= 5);
  if (
    lineup.length !== 9 ||
    new Set(lineup.map(({ profile }) => profile.position)).size !== 9 ||
    lineup.some(({ profile }) => !positions.includes(String(profile.position))) ||
    rotation.length !== 5
  ) {
    invalid(
      'Use nine starters with one at each position, including DH, and five starting pitchers.',
    );
  }
}

function bumpRoster(db: DatabaseSync, team: string) {
  db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?').run(team);
}

export function reorderRoster(db: DatabaseSync, team: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    if (managedTeam(db, team).revision !== row.revision) conflict();
    const active = managedPlayers(db, team).filter(({ retired }) => !retired);
    reorderRole(db, active, 'batter', row.lineup, 9);
    reorderRole(db, active, 'pitcher', row.rotation, 5);
    validateActiveRoster(db, team);
    bumpRoster(db, team);
    return managedPlayers(db, team);
  });
}

function reorderRole(
  db: DatabaseSync,
  active: ManagedPlayer[],
  role: ManagedPlayer['role'],
  requested: unknown,
  size: number,
) {
  const players = active.filter((player) => player.role === role);
  const ids = players.map(({ id }) => id);
  if (
    !Array.isArray(requested) ||
    requested.length !== size ||
    new Set(requested).size !== size ||
    requested.some((id) => !ids.includes(id))
  )
    invalid(`Select ${size} distinct ${role}s.`);
  const ordered = [...requested, ...ids.filter((id) => !requested.includes(id))];
  const move = db.prepare('UPDATE roster_players SET slot=?,revision=revision+1 WHERE id=?');
  const high = Number(db.prepare('SELECT max(slot) AS slot FROM roster_players').get()?.slot ?? 0);
  ordered.forEach((id, index) => move.run(high + 1 + index, id));
  ordered.forEach((id, index) => move.run(index + 1, id));
}

export function replacePlayer(db: DatabaseSync, team: string, id: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    if (managedTeam(db, team).revision !== row.revision) conflict();
    const player = managedPlayer(db, team, id);
    if (player.retired) conflict('This player has retired.');
    const core = player.role === 'batter' ? 9 : 5;
    if (row.generate !== true && player.slot <= core)
      conflict('Replace a starter or move them to a reserve slot before retiring them.');
    const high = Number(
      db
        .prepare('SELECT max(slot) AS slot FROM roster_players WHERE team_id=? AND role=?')
        .get(team, player.role)?.slot ?? 0,
    );
    db.prepare('UPDATE roster_players SET retired=1,slot=?,revision=revision+1 WHERE id=?').run(
      high + 1,
      id,
    );
    if (row.generate === true)
      generateReplacement(db, team, player, typeof row.locale === 'string' ? row.locale : 'en-US');
    validateActiveRoster(db, team);
    bumpRoster(db, team);
    return managedPlayers(db, team);
  });
}

function generateReplacement(
  db: DatabaseSync,
  team: string,
  player: ManagedPlayer,
  locale: string,
) {
  const seed = randomInt(0, 2 ** 32);
  const id = randomUUID();
  const profile = {
    ...defaultMeasurements(id),
    ...generateDraftPlayer({
      id,
      seed,
      role: player.role,
      position: player.profile.position as Position | undefined,
    }),
    locale,
  };
  fillPortraitDefaults(id, profile);
  const { firstName, lastName } = previewNames(readWorld(db, true), seed, locale)[0];
  db.prepare('INSERT INTO roster_players(id,team_id,role,slot,player) VALUES (?,?,?,?,?)').run(
    id,
    team,
    player.role,
    player.slot,
    JSON.stringify({ ...profile, id, firstName, lastName, name: `${firstName} ${lastName}` }),
  );
}
