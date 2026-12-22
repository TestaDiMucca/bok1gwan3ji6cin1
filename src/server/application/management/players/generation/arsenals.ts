import { randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ManagedPlayer } from '#models/management';
import type { PitchRepertoire } from '#models/player-profile';
import { pitchUsage } from '#models/pitch-types';
import { randomFor } from '#helpers/generation/selection';
import { generatePitchArsenal } from '#server/world/seeding/players/pitch-arsenals';
import { inTransaction } from '#server/infrastructure/storage/database';
import { conflict, invalid, object } from '#server/application/management/errors';
import { managedPlayer } from '../rosters.ts';

function arsenalPreview(player: ManagedPlayer, seed: number, replace: boolean) {
  const twoWay = player.profile.twoWay as
    | {
        role?: string;
        repertoire?: PitchRepertoire;
        pitchingProfile?: import('#models/player-profile').PitcherProfile;
      }
    | undefined;
  const existing =
    player.role === 'pitcher'
      ? (player.profile.repertoire as PitchRepertoire | undefined)
      : twoWay?.role === 'pitcher'
        ? twoWay.repertoire
        : undefined;
  if (!existing?.length) invalid('Select players with a pitching repertoire.');
  const generated = generatePitchArsenal(
    seed,
    player.id,
    player.role === 'batter' ? 'neutral' : player.slot <= 5 ? 'starter' : 'relief',
    (player.role === 'batter'
      ? twoWay?.pitchingProfile
      : (player.profile.pitchingProfile ?? {})) as import('#models/player-profile').PitcherProfile,
    player.profile.throws === 'left' ? 'left' : 'right',
  );
  const quirks = player.profile.quirks as { key?: string }[] | undefined;
  if (replace) {
    if (!quirks?.some(({ key }) => key === 'kbSpecialist')) return generated;
    // A specialist keeps the knuckleball and its fastball when values are replaced.
    return [
      {
        kind: 'knuckleball',
        velocity: existing.find(({ kind }) => kind === 'knuckleball')?.velocity ?? 74,
        usage: 0.85,
        quality: 0.25,
      },
      {
        kind: 'fastball',
        velocity: existing.find(({ kind }) => kind === 'fastball')?.velocity ?? 87,
        usage: 0.15,
        quality: 0,
      },
    ] as PitchRepertoire;
  }
  const [first, ...rest] = existing.map((pitch) => ({
    ...pitch,
    usage: pitch.usage ?? pitchUsage(pitch.kind),
    quality:
      pitch.quality ??
      Math.round((randomFor(seed, `${player.id}/arsenal/quality/${pitch.kind}`)() - 0.5) * 100) /
        100,
  }));
  return [first, ...rest] as PitchRepertoire;
}

/** Preview and commit the same seeded results for the selected club players. */
export function regenerateTeamArsenals(db: DatabaseSync, team: string, input: unknown) {
  const request = object(input);
  if (!Array.isArray(request.players) || !request.players.length || request.players.length > 50)
    invalid('Select one to fifty players.');
  const selected = request.players.map((value) => {
    const row = object(value);
    if (typeof row.id !== 'string' || !Number.isSafeInteger(row.revision))
      invalid('Select valid players.');
    return { id: row.id, revision: row.revision };
  });
  if (new Set(selected.map(({ id }) => id)).size !== selected.length)
    invalid('Select distinct players.');
  const preview = request.preview === true;
  const seed = request.seed === undefined && preview ? randomInt(0, 2 ** 32) : request.seed;
  if (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0 || seed >= 2 ** 32)
    invalid('Use a valid arsenal seed.');
  if (typeof request.replace !== 'boolean') invalid('Choose whether to replace existing pitches.');
  const replace = request.replace;
  return inTransaction(db, () => {
    const entries = selected.map(({ id, revision }) => {
      const player = managedPlayer(db, team, id);
      if (player.revision !== revision || player.retired) conflict();
      const repertoire = arsenalPreview(player, seed, replace);
      return { player, repertoire };
    });
    if (!preview) {
      const update = db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=?');
      for (const { player, repertoire } of entries) {
        const profile =
          player.role === 'pitcher'
            ? { ...player.profile, repertoire }
            : { ...player.profile, twoWay: { ...object(player.profile.twoWay), repertoire } };
        update.run(JSON.stringify(profile), player.id);
      }
    }
    return {
      seed,
      entries: entries.map(({ player, repertoire }) => ({
        id: player.id,
        revision: player.revision,
        name: String(player.profile.name),
        repertoire,
      })),
    };
  });
}
