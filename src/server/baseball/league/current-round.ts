import type { DatabaseSync } from 'node:sqlite';
import type { SimulatableRound } from '#models/admin';
import { readClock } from './clock-repository.ts';
import { seasonHasChampion } from '#server/baseball/league/scheduling/playoff-repository';
import { readCurrentSeasons } from './repository.ts';

export function simulatableRounds(db: DatabaseSync): SimulatableRound[] {
  const seasons = readCurrentSeasons(db).filter(({ schedulePublished }) => schedulePublished);
  const active = new Set(seasons.map(({ id }) => id));
  return seasons
    .filter(
      ({ id, mode, partnerSeasonId }) =>
        mode === 'constant' &&
        !seasonHasChampion(db, id) &&
        (!partnerSeasonId || active.has(partnerSeasonId)),
    )
    .map(({ leagueId, leagueName, id }) => ({
      leagueId,
      leagueName,
      seasonId: id,
      slate: readClock(db, id)?.slate ?? 1,
    }));
}
