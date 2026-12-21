import type { DatabaseSync } from 'node:sqlite';
import type { ClubStyle } from '#models/league/league';
import type { LeagueEcosystem } from '#models/league/ecosystem';
import type { LeagueClass } from '#models/league/classification';
import { randomFor } from '#helpers/generation/selection';
import { originGenerator } from '#server/baseball/players/origin/origin';
import {
  defaultMeasurements,
  fillPortraitDefaults,
} from '#server/application/management/portraits';
import { previewNames, readWorldSettings } from '#server/application/management/world/world';
import { generateRoster } from './roster.ts';

/** World name pools and origins apply to previews and permanent roster creation alike. */
export function generateWorldRoster(
  db: DatabaseSync,
  key: string,
  seed: number,
  style: ClubStyle,
  locale: string,
  classification?: LeagueClass,
  ecosystem?: LeagueEcosystem,
) {
  const roster = generateRoster({
    teamId: key,
    seed,
    style,
    originFor: originGenerator(db, seed),
    classification,
    ecosystem,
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
    T extends {
      id: string;
      firstName: string;
      lastName: string;
      name: string;
      locale?: string;
      gender?: 'M' | 'F';
    },
  >(
    player: T,
  ): T => {
    const profile = { ...defaultMeasurements(player.id), ...player };
    fillPortraitDefaults(player.id, profile);
    if (!customized) return profile;
    const nameSeed = Math.floor(randomFor(seed, player.id)() * 2 ** 32);
    const { firstName, lastName } = previewNames(
      world,
      nameSeed,
      player.locale ?? locale,
      player.gender === 'F' ? 'female' : 'male',
    )[0];
    return {
      ...profile,
      firstName,
      lastName,
      name: ['ja', 'ko', 'zh', 'vi', 'yue-HK', 'yue-MO'].includes(player.locale ?? locale)
        ? `${lastName} ${firstName}`
        : `${firstName} ${lastName}`,
    };
  };
}
