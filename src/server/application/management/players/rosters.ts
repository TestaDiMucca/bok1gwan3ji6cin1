import { validatedBirthplace } from '#server/baseball/players/origin/origin';
import { associatePlayer } from '#server/baseball/players/memberships';
import { profileInterests } from '#server/baseball/players/interests';
import { saveQuirkGeneration } from './quirks/provenance.ts';
import { validQuirks } from '#simulation/differentiation/quirks';
import { portraitLocale, validatedArtwork } from '#server/application/management/portraits';
import type { DatabaseSync } from 'node:sqlite';
import type { ManagedPlayer } from '#models/management';
import { inTransaction } from '#server/infrastructure/storage/database';
import {
  writeRerolledAbilities,
  writeRerolledQuirks,
  writeRerolledPlayer,
} from '#server/application/management/players/generation/player-draft';
import { managedTeam } from '#server/application/management/leagues/clubs';
import {
  conflict,
  invalid,
  missing,
  object,
  validateText,
} from '#server/application/management/errors';
import { recordTemporaryEvent } from '#server/world/temporary-events/repository';
import { rosterMoveMetadata } from '#server/baseball/players/roster-movement';
import { refreshPlayerDirectoryKeys } from '#server/baseball/players/directory-index';
import { pitchTypes, pitchVelocityBounds, type PitchKind } from '#models/pitch-types';
import { rosterPromotionHeadline } from '#server/world/news/roster-headlines';
import { readTactics, saveTactics } from '#server/baseball/discipline/tendencies';
import { disciplineHistory } from '#server/baseball/discipline/history';
import { playerEcosystems, setPlayerEcosystems } from '#server/baseball/players/ecosystems';

const positions = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
const fieldPositions = positions.filter((position) => position !== 'DH');
const playerQuery = `SELECT id,role,slot,player,revision,retired,
  EXISTS(SELECT 1 FROM pending_player_retirements r WHERE r.player_id=club_roster.id) AS retirementPending FROM club_roster`;

function playerRow(row: Record<string, unknown>): ManagedPlayer {
  return {
    id: String(row.id),
    role: row.role as ManagedPlayer['role'],
    slot: Number(row.slot),
    profile: JSON.parse(String(row.player)),
    revision: Number(row.revision),
    retired: Boolean(row.retired),
    retirementPending: Boolean(row.retirementPending),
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
  return {
    ...playerRow(row),
    eligibleEcosystems: playerEcosystems(db, id),
    disciplineTactics: readTactics(db, id),
    disciplineHistory: disciplineHistory(db, 'player', id, true),
  };
}

const profileRatings = {
  battingProfile: { contact: [-1, 1], power: [-1, 1], zoneCoverage: [-1, 1], boxSetup: [1, 1.25] },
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

function playerIdentity(
  db: DatabaseSync,
  input: Record<string, unknown>,
  previous: Record<string, unknown>,
) {
  const firstName = validateText(input.firstName, 'first name');
  const lastName = validateText(input.lastName, 'last name');
  const familyFirst = input.name
    ? input.name === `${lastName} ${firstName}`
    : previous.name === `${previous.lastName} ${previous.firstName}`;
  const birthplace = validatedBirthplace(db, input, previous);
  const hometown = birthplace?.kind === 'city' ? birthplace.cityId : undefined;
  return {
    firstName,
    lastName,
    gender: playerGender(input.gender === undefined ? previous.gender : input.gender),
    name: familyFirst ? `${lastName} ${firstName}` : `${firstName} ${lastName}`,
    hometown,
    birthplace,
    nickname: input.nickname ? validateText(input.nickname, 'nickname') : undefined,
    interests: profileInterests(db, input, previous),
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

function playerGender(value: unknown) {
  return value == null || value === '' ? 'M' : option(value, ['F', 'M'], 'gender');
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

function repertoire(input: unknown, previous?: unknown) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 5)
    invalid('Give a pitcher one to five pitches.');
  const pitches = input.map((value) => {
    const pitch = object(value);
    const kind = option(pitch.kind, Object.keys(pitchTypes), 'pitch') as PitchKind;
    const [minimum, maximum] = pitchVelocityBounds(kind);
    const legacy =
      Array.isArray(previous) &&
      previous.some(
        (old: unknown) =>
          typeof old === 'object' &&
          old !== null &&
          'kind' in old &&
          'velocity' in old &&
          old.kind === kind &&
          old.velocity === pitch.velocity,
      );
    return {
      kind,
      velocity: numeric(
        pitch.velocity,
        'Pitch velocity',
        legacy ? 45 : minimum,
        legacy ? 105 : maximum,
      ),
      ...(pitch.usage == null ? {} : { usage: numeric(pitch.usage, 'Pitch usage', 0, 1) }),
      ...(pitch.quality == null ? {} : { quality: numeric(pitch.quality, 'Pitch quality', -1, 1) }),
    };
  });
  if (new Set(pitches.map(({ kind }) => kind)).size !== pitches.length)
    invalid('Use distinct pitch types.');
  if (pitches.some(({ kind }) => kind === 'knuckleball') && pitches.length > 3)
    invalid('Use a knuckleball and at most two other pitches.');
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

function twoWaySkill(value: unknown, role: ManagedPlayer['role'], previous?: unknown) {
  if (value == null) return undefined;
  const skill = object(value);
  if (role === 'batter' && skill.role === 'pitcher') {
    const profiles = ratings({ pitchingProfile: skill.pitchingProfile });
    return {
      role: 'pitcher',
      repertoire: repertoire(skill.repertoire, previous && object(previous).repertoire),
      pitchingProfile: profiles.pitchingProfile,
    };
  }
  if (role === 'pitcher' && skill.role === 'batter') {
    const profiles = ratings({ battingProfile: skill.battingProfile });
    return {
      role: 'batter',
      position: option(skill.position, positions, 'two-way position'),
      penaltyScale: numeric(skill.penaltyScale, 'two-way penalty', 0, 1),
      bats: option(skill.bats, ['left', 'right', 'switch'], 'batting hand'),
      battingProfile: profiles.battingProfile,
    };
  }
  return invalid('Choose a valid secondary player role.');
}

export function hasValidTwoWay(value: unknown, role: ManagedPlayer['role']) {
  try {
    const skill = object(value);
    object(role === 'pitcher' ? skill.battingProfile : skill.pitchingProfile);
    return twoWaySkill(skill, role, skill) !== undefined;
  } catch {
    return false;
  }
}

export function validatePlayerProfile(
  db: DatabaseSync,
  id: string,
  role: ManagedPlayer['role'],
  profile: Record<string, unknown>,
  previous: Record<string, unknown> = {},
) {
  const quirks = profile.quirks ?? previous.quirks ?? [];
  if (!validQuirks(quirks, role))
    invalid('Choose eligible, distinct quirks with strengths from zero to one.');
  if (
    quirks.some(({ key }) => key === 'fullTwp') &&
    !hasValidTwoWay(profile.twoWay ?? previous.twoWay, role)
  )
    invalid('Full TWP requires both role profiles.');
  const stamina =
    previous.pitchingProfile == null ? undefined : object(previous.pitchingProfile).stamina;
  const attributes =
    stamina == null
      ? profile
      : { ...profile, pitchingProfile: { stamina, ...object(profile.pitchingProfile ?? {}) } };
  return {
    id,
    quirks,
    quirkGeneration: saveQuirkGeneration(profile, previous),
    ...playerIdentity(db, profile, previous),
    ...ratings(attributes),
    locale:
      typeof previous.locale === 'string' ? previous.locale : portraitLocale(id, profile.locale),
    portrait: validatedArtwork(db, profile.portrait, previous.portrait),
    twoWay: twoWaySkill(profile.twoWay ?? previous.twoWay, role, previous.twoWay),
    ...(role === 'pitcher'
      ? { repertoire: repertoire(profile.repertoire, previous.repertoire) }
      : defense(profile)),
  };
}

export function savePlayer(db: DatabaseSync, team: string, id: string, input: unknown) {
  const row = object(input);
  const profile = object(row.profile);
  return inTransaction(db, () => {
    const player = managedPlayer(db, team, id);
    if (player.revision !== row.revision) conflict();
    if (player.retired) conflict('This player has retired.');
    if (row.eligibleEcosystems !== undefined) setPlayerEcosystems(db, id, row.eligibleEcosystems);
    const edited = validatePlayerProfile(db, id, player.role, profile, player.profile);
    saveTactics(db, id, profile.disciplineTactics);
    db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=?').run(
      JSON.stringify(edited),
      id,
    );
    refreshPlayerDirectoryKeys(db, id, player.role, edited);
    validateActiveRoster(db, team);
    bumpRoster(db, team);
    return managedPlayer(db, team, id);
  });
}

export function validateActiveRoster(db: DatabaseSync, team: string) {
  const active = managedPlayers(db, team).filter(({ retired }) => !retired);
  const lineup = active.filter(({ role, slot }) => role === 'batter' && slot <= 9);
  const rotation = active.filter(({ role, slot }) => role === 'pitcher' && slot <= 5);
  const lineupPositions = new Set(lineup.map(({ profile }) => profile.position));
  const validPositions =
    (lineupPositions.size === positions.length &&
      positions.every((position) => lineupPositions.has(position)) &&
      !lineup.some(({ profile }) => !positions.includes(String(profile.position)))) ||
    (lineupPositions.size === fieldPositions.length &&
      fieldPositions.every((position) => lineupPositions.has(position)) &&
      !lineup.some(({ profile }) => !fieldPositions.includes(String(profile.position))));
  if (lineup.length !== 9 || !validPositions || rotation.length !== 5) {
    invalid(
      'Use nine starters with each field position and, if selected, a DH, plus five starting pitchers.',
    );
  }
}

function bumpRoster(db: DatabaseSync, team: string) {
  db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?').run(team);
}

export function reorderRoster(db: DatabaseSync, team: string, input: unknown, now = Date.now()) {
  const row = object(input);
  return inTransaction(db, () => {
    if (managedTeam(db, team).revision !== row.revision) conflict();
    const active = managedPlayers(db, team).filter(({ retired }) => !retired);
    reorderRole(db, team, active, 'batter', row.lineup, 9, now);
    reorderRole(db, team, active, 'pitcher', row.rotation, 5, now);
    validateActiveRoster(db, team);
    bumpRoster(db, team);
    return managedPlayers(db, team);
  });
}

/** Promote an existing reserve into an open starter slot in the current transaction. */
export function promoteRosterVacancy(
  db: DatabaseSync,
  team: string,
  role: ManagedPlayer['role'],
  slot: number,
  candidate: string,
  now: number,
) {
  if (!db.isTransaction) throw new Error('Roster promotion requires a transaction.');
  const active = managedPlayers(db, team).filter(
    (player) => !player.retired && player.role === role,
  );
  const size = role === 'batter' ? 9 : 5;
  if (
    slot < 1 ||
    slot > size ||
    active.some((player) => player.slot === slot) ||
    !active.some((player) => player.id === candidate && player.slot > size)
  )
    conflict('Choose a reserve and an open starter slot.');
  const starters = Array.from({ length: size }, (_, index) =>
    index + 1 === slot ? candidate : active.find((player) => player.slot === index + 1)?.id,
  );
  reorderRole(db, team, active, role, starters, size, now);
  validateActiveRoster(db, team);
  bumpRoster(db, team);
}

function reorderRole(
  db: DatabaseSync,
  team: string,
  active: ManagedPlayer[],
  role: ManagedPlayer['role'],
  requested: unknown,
  size: number,
  now: number,
) {
  const players = active.filter((player) => player.role === role);
  const ids = players.map(({ id }) => id);
  const previousSlots = new Map(players.map(({ id, slot }) => [id, slot]));
  if (
    !Array.isArray(requested) ||
    requested.length !== size ||
    new Set(requested).size !== size ||
    requested.some((id) => !ids.includes(id))
  )
    invalid(`Select ${size} distinct ${role}s.`);
  const ordered = [...requested, ...ids.filter((id) => !requested.includes(id))];
  const nextStarters = new Set(ordered.slice(0, size));
  const promoted = ordered.slice(0, size).filter((id) => previousSlots.get(id)! > size);
  const demoted = players
    .filter(({ id, slot }) => slot <= size && !nextStarters.has(id))
    .map(({ id }) => id);
  const move = db.prepare(
    'UPDATE player_memberships SET slot=? WHERE player_id=? AND ended_at IS NULL',
  );
  const high = Number(db.prepare('SELECT max(slot) AS slot FROM club_roster').get()?.slot ?? 0);
  ordered.forEach((id, index) => move.run(high + 1 + index, id));
  ordered.forEach((id, index) => move.run(index + 1, id));
  ordered.forEach((id, index) => {
    const previousSlot = previousSlots.get(id)!;
    const nextSlot = index + 1;
    const metadata = rosterMoveMetadata(role, previousSlot, nextSlot);
    if (metadata)
      recordTemporaryEvent(
        db,
        {
          ownerType: 'team',
          ownerId: team,
          subjectType: 'player',
          subjectId: id,
          eventType: 'roster-move',
          metadata,
        },
        now,
      );
  });
  const bump = db.prepare('UPDATE players SET revision=revision+1 WHERE id=?');
  ordered.forEach((id) => bump.run(id));
  const headlineRole = role === 'batter' ? 'lineup' : 'rotation';
  for (let index = 0; index < Math.min(promoted.length, demoted.length); index++)
    rosterPromotionHeadline(db, team, headlineRole, promoted[index], demoted[index], now);
}

export function replacePlayer(db: DatabaseSync, team: string, id: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    if (managedTeam(db, team).revision !== row.revision) conflict();
    const player = managedPlayer(db, team, id);
    if (row.generate === true) {
      writeRerolledPlayer(db, player);
      return managedPlayers(db, team);
    }
    if (player.retired) conflict('This player has retired.');
    const core = player.role === 'batter' ? 9 : 5;
    if (row.generate !== true && player.slot <= core)
      conflict('Replace a starter or move them to a reserve slot before retiring them.');
    associatePlayer(db, id, null);
    db.prepare('UPDATE players SET retired=1,revision=revision+1 WHERE id=?').run(id);
    validateActiveRoster(db, team);
    bumpRoster(db, team);
    return managedPlayers(db, team);
  });
}

export function rerollManagedPlayer(db: DatabaseSync, team: string, id: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    const player = managedPlayer(db, team, id);
    if (player.revision !== row.revision) conflict();
    writeRerolledPlayer(db, player);
    return managedPlayer(db, team, id);
  });
}

export function rerollManagedPlayerAbilities(
  db: DatabaseSync,
  team: string,
  id: string,
  input: unknown,
) {
  const row = object(input);
  return inTransaction(db, () => {
    const player = managedPlayer(db, team, id);
    if (player.revision !== row.revision) conflict();
    writeRerolledAbilities(db, player);
    return managedPlayer(db, team, id);
  });
}

export function rerollManagedTeamAbilities(db: DatabaseSync, team: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    const managed = managedTeam(db, team);
    if (managed.revision !== row.revision) conflict();
    const league = db.prepare('SELECT class_locked FROM leagues WHERE id=?').get(managed.leagueId)!;
    if (league.class_locked)
      conflict('Team-wide ability rerolls are locked after the first game starts.');
    const players = managedPlayers(db, team).filter(({ retired }) => !retired);
    if (players.length === 0) conflict('This club has no active players to update.');
    for (const player of players) writeRerolledAbilities(db, player);
    return managedPlayers(db, team);
  });
}

export function rerollManagedTeamQuirks(db: DatabaseSync, team: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    if (managedTeam(db, team).revision !== row.revision) conflict();
    const players = managedPlayers(db, team).filter(({ retired }) => !retired);
    if (!players.length) conflict('This club has no active players to update.');
    for (const player of players) writeRerolledQuirks(db, player);
    return managedPlayers(db, team);
  });
}
