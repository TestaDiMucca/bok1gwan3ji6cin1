import type { DatabaseSync } from 'node:sqlite';
import type { ClubStyle } from '#models/league/league';
import type { LeagueClass } from '#models/league/classification';
import { randomFor } from '#helpers/generation/selection';
import { originGenerator } from '#server/players/origin/origin';
import { defaultMeasurements, fillPortraitDefaults } from '#server/management/portraits';
import { previewNames, readWorldSettings } from '#server/management/world/world';
import { generateRoster } from './roster.ts';

/** World name pools and origins apply to previews and permanent roster creation alike. */
export function generateWorldRoster(
  db: DatabaseSync,
  key: string,
  seed: number,
  style: ClubStyle,
  locale: string,
  classification?: LeagueClass,
) {
  const roster = generateRoster({
    teamId: key,
    seed,
    style,
    originFor: originGenerator(db, seed),
    classification,
  });
  const project = worldPlayerProjector(db, seed, locale);
  return {
    lineup: roster.lineup.map(project),
    rotation: roster.rotation.map(project),
    bench: roster.bench.map(project),
    bullpen: roster.bullpen.map(project),
  };
}

export function worldPlayerProjector(db: DatabaseSync, seed: number, locale: string) {
  const world = readWorldSettings(db, true);
  const customized = world.pools.some(({ kind }) => kind === 'first' || kind === 'last');
  return <
    T extends { id: string; firstName: string; lastName: string; name: string; locale?: string },
  >(
    player: T,
  ): T => {
    const profile = { ...defaultMeasurements(player.id), ...player };
    fillPortraitDefaults(player.id, profile);
    if (!customized) return profile;
    const nameSeed = Math.floor(randomFor(seed, player.id)() * 2 ** 32);
    const { firstName, lastName } = previewNames(world, nameSeed, player.locale ?? locale)[0];
    return { ...profile, firstName, lastName, name: `${firstName} ${lastName}` };
  };
}
