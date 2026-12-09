import { randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Position } from '#models/exhibition';
import type { ManagedPlayer, PlayerDraft, WorldSettings } from '#models/management';
import { defaultMeasurements, fillPortraitDefaults } from '#server/management/portraits';
import { playerGeneration } from '#data/generation/player-tuning';
import { previewNames, readWorld } from '#server/management/world/world';
import { originGenerator } from '#server/players/origin/origin';
import { generateDraftPlayer } from '#server/seeding/players/roster';

export function generatePlayerDraft(
  world: WorldSettings,
  role: ManagedPlayer['role'],
  db?: DatabaseSync,
  options: {
    readonly id?: string;
    readonly position?: Position;
    readonly utilityMultiplier?: number;
  } = {},
): PlayerDraft {
  const id = options.id ?? randomUUID();
  const seed = randomInt(0, 2 ** 32);
  const appearanceKey = options.id ? `${id}/reroll/${seed}` : id;
  const generated = generateDraftPlayer({
    id,
    seed,
    role,
    ...(options.position && { position: options.position }),
    originFor: db ? originGenerator(db, seed) : undefined,
    ...(options.id && { secondaryTrainingKey: appearanceKey }),
    ...(options.utilityMultiplier && { utilityMultiplier: options.utilityMultiplier }),
  });
  const { firstName, lastName } = previewNames(world, seed, generated.locale ?? 'en-US')[0];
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
  const profile = generatePlayerDraft(readWorld(db, true), player.role, db, {
    id: player.id,
    ...(player.role === 'batter' &&
      typeof player.profile.position === 'string' && {
        position: player.profile.position as Position,
      }),
    ...(player.role === 'batter' &&
      player.slot > 9 && { utilityMultiplier: playerGeneration.benchUtilityMultiplier }),
  }).profile;
  db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=?').run(
    JSON.stringify(profile),
    player.id,
  );
}
