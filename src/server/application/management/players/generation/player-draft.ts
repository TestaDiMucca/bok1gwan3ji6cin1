import { randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Position } from '#models/exhibition';
import type { ClubStyle } from '#models/league/league';
import type { ManagedPlayer, PlayerDraft, WorldSettings } from '#models/management';
import {
  defaultMeasurements,
  fillPortraitDefaults,
} from '#server/application/management/portraits';
import { playerGeneration } from '#data/generation/player-tuning';
import { previewNames, readWorldSettings } from '#server/application/management/world/world';
import { originGenerator } from '#server/baseball/players/origin/origin';
import { generateDraftPlayer } from '#server/world/seeding/players/roster';
import { refreshPlayerDirectoryKeys } from '#server/baseball/players/directory-index';
import { generateQuirks } from '#simulation/differentiation/quirks';
import { hasValidTwoWay } from '../rosters.ts';

export function generatePlayerDraft(
  world: WorldSettings,
  role: ManagedPlayer['role'],
  db?: DatabaseSync,
  options: {
    readonly id?: string;
    readonly seed?: number;
    readonly position?: Position;
    readonly utilityMultiplier?: number;
    readonly ecosystem?: import('#models/league/ecosystem').LeagueEcosystem;
    readonly style?: ClubStyle;
    readonly originFor?: ReturnType<typeof originGenerator>;
  } = {},
): PlayerDraft {
  const id = options.id ?? randomUUID();
  const seed = options.seed ?? randomInt(0, 2 ** 32);
  const appearanceKey = options.id ? `${id}/reroll/${seed}` : id;
  const generated = generateDraftPlayer({
    id,
    seed,
    role,
    ecosystem: options.ecosystem,
    style: options.style,
    ...(options.position && { position: options.position }),
    originFor: options.originFor ?? (db ? originGenerator(db, seed) : undefined),
    ...(options.id && { secondaryTrainingKey: appearanceKey }),
    ...(options.utilityMultiplier && { utilityMultiplier: options.utilityMultiplier }),
  });
  const { firstName, lastName } = previewNames(
    world,
    seed,
    generated.locale ?? 'en-US',
    generated.gender === 'F' ? 'female' : 'male',
  )[0];
  const profile = {
    ...defaultMeasurements(appearanceKey),
    ...generated,
    firstName,
    lastName,
    name: ['ja', 'ko', 'zh', 'vi', 'yue-HK', 'yue-MO'].includes(generated.locale ?? '')
      ? `${lastName} ${firstName}`
      : `${firstName} ${lastName}`,
    locale: generated.locale ?? 'en-US',
  };
  fillPortraitDefaults(appearanceKey, profile);
  return { id, role, profile };
}

/** Replace only the player profile; the player row, membership, and statistics keep their IDs. */
export function writeRerolledPlayer(db: DatabaseSync, player: ManagedPlayer): void {
  const profile = rerolledProfile(db, player);
  db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=?').run(
    JSON.stringify(profile),
    player.id,
  );
  refreshPlayerDirectoryKeys(db, player.id, player.role, profile);
}

export function writeRerolledAbilities(
  db: DatabaseSync,
  player: ManagedPlayer,
  options: RerollOptions = {},
): void {
  const generated = rerolledProfile(db, player, options);
  const profile = { ...player.profile };
  const fields = [
    'traits',
    'fieldingProfile',
    'battingProfile',
    'pitchingProfile',
    'repertoire',
    'twoWay',
    'secondaryPositions',
    'trainedPositions',
    'quirks',
    'quirkGeneration',
    'bats',
    'throws',
  ] as const;
  for (const field of fields) {
    if (generated[field] === undefined) delete profile[field];
    else profile[field] = generated[field];
  }
  db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=?').run(
    JSON.stringify(profile),
    player.id,
  );
}

export function writeRerolledQuirks(db: DatabaseSync, player: ManagedPlayer): void {
  const seed = randomInt(0, 2 ** 32);
  const utilityMultiplier =
    player.role === 'batter' && player.slot > 9
      ? playerGeneration.benchUtilityMultiplier
      : undefined;
  const quirks = generateQuirks(
    seed,
    player.id,
    player.role,
    undefined,
    hasValidTwoWay(player.profile.twoWay, player.role) ? [] : ['fullTwp'],
    undefined,
    utilityMultiplier,
  );
  const quirkGeneration = {
    source: 'generated',
    seed,
    quirks,
    ...(utilityMultiplier && { utilityMultiplier }),
  };
  const profile = { ...player.profile, quirks, quirkGeneration };
  db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=?').run(
    JSON.stringify(profile),
    player.id,
  );
}

type RerollOptions = {
  seed?: number;
  style?: ClubStyle;
  world?: WorldSettings;
  originFor?: ReturnType<typeof originGenerator>;
};

function rerolledProfile(db: DatabaseSync, player: ManagedPlayer, options: RerollOptions = {}) {
  const { world, ...generation } = options;
  return generatePlayerDraft(world ?? readWorldSettings(db, true), player.role, db, {
    ...generation,
    id: player.id,
    ecosystem: player.eligibleEcosystems?.length === 1 ? player.eligibleEcosystems[0] : undefined,
    ...(player.role === 'batter' &&
      typeof player.profile.position === 'string' && {
        position: player.profile.position as Position,
      }),
    ...(player.role === 'batter' &&
      player.slot > 9 && { utilityMultiplier: playerGeneration.benchUtilityMultiplier }),
  }).profile;
}
