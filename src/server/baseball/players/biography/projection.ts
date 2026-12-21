import type { DatabaseSync } from 'node:sqlite';
import type { Player } from '#models/exhibition';
import type { PlayerBiography } from '#models/league/league-stats';
import { interestNames } from '../interests.ts';

export function playerBiography(
  db: DatabaseSync,
  player: Player & PlayerBiography,
): PlayerBiography {
  const hometownId =
    player.hometown ?? (player.birthplace?.kind === 'city' ? player.birthplace.cityId : undefined);
  const city = hometownId
    ? db.prepare('SELECT name FROM world_cities WHERE id=?').get(hometownId)?.name
    : undefined;
  return {
    nickname: player.nickname,
    hometown:
      typeof city === 'string'
        ? city
        : player.birthplace?.kind === 'abroad'
          ? player.birthplace.placeName
          : undefined,
    birthplace: player.birthplace,
    hometownId: typeof city === 'string' ? hometownId : undefined,
    age: player.age,
    height: player.height,
    weight: player.weight,
    interests: interestNames(db, player.interests),
    bats: player.bats,
    throws: player.throws,
    secondaryPositions: player.secondaryPositions,
  };
}
