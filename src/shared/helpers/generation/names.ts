import type { Random } from '../random.ts';
import { pick, sampleDistinct } from './selection.ts';

export interface PersonalNamePools {
  readonly firstNames: readonly string[];
  readonly lastNames: readonly string[];
}

export interface LocationName {
  readonly name: string;
  readonly abbreviation: string;
  readonly timeZone?: string;
}

export function generatePlayerName(pools: PersonalNamePools, random: Random) {
  const firstName = pick(pools.firstNames, random);
  const lastName = pick(pools.lastNames, random);
  return { firstName, lastName, name: `${firstName} ${lastName}` };
}

export function playerSurname(player: { name: string; lastName?: string }): string {
  return player.lastName || player.name.trim().split(/\s+/).at(-1) || player.name;
}

export function generateLocations(
  pool: readonly LocationName[],
  count: number,
  random: Random,
): LocationName[] {
  return sampleDistinct(pool, count, random);
}
