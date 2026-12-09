import { randomFor, sampleDistinct } from '#helpers/generation/selection';
import type { LeagueDivision, SeasonPreset } from '#models/league/league';
import {
  expandSeries,
  type SchedulePosition,
  type VenuePair,
} from '#simulation/league/series-schedule';

/** Seeded round-robin factors give every club exactly one opponent per round. */
export function expandedSchedule(
  divisions: readonly LeagueDivision[],
  seed: number,
  preset: SeasonPreset,
): (VenuePair & SchedulePosition)[] {
  const teams = divisions.flatMap(({ id, teams }) =>
    teams.map((team) => ({ id: team.id, division: id })),
  );
  const shuffled = sampleDistinct(teams, teams.length, randomFor(seed, 'expanded-schedule/clubs'));
  const byId = new Map(teams.map((team) => [team.id, team.division]));
  const candidates = sampleDistinct(
    Array.from({ length: teams.length - 1 }, (_, index) => roundRobin(shuffled, index)),
    teams.length - 1,
    randomFor(seed, 'expanded-schedule/rounds'),
  );
  const count = preset === 'full' ? 27 : 3;
  const unseen = [...candidates];
  const chosen: VenuePair[][] = [];
  const encounters = new Map<string, number>();
  for (let index = 0; index < count; index++) {
    // A complete round-robin first ensures every opponent is faced in full seasons.
    const pool = unseen.length
      ? unseen
      : Array.from({ length: 96 }, (_, candidate) => {
          const random = randomFor(seed, `expanded-schedule/extra/${index}/${candidate}`);
          return roundRobin(sampleDistinct(teams, teams.length, random), 0);
        });
    const round = bestRound(pool, encounters, byId);
    if (unseen.length) unseen.splice(unseen.indexOf(round), 1);
    chosen.push(round);
    for (const pair of round) {
      const key = pairKey(pair);
      encounters.set(key, (encounters.get(key) ?? 0) + 1);
    }
  }
  const mirrored = [
    ...chosen,
    ...chosen.map((round) =>
      round.map(({ homeId, awayId }) => ({ homeId: awayId, awayId: homeId })),
    ),
  ];
  return preset === 'full'
    ? expandSeries(mirrored)
    : mirrored.flatMap((round, slate) =>
        round.map((pair, slot) => ({ ...pair, slate: slate + 1, slot: slot + 1 })),
      );
}

function roundRobin<T extends { id: string }>(teams: readonly T[], index: number): VenuePair[] {
  const rotating = teams.slice(1);
  const order = [teams[0], ...rotating.slice(index), ...rotating.slice(0, index)];
  return order.slice(0, order.length / 2).map((team, slot) => ({
    homeId: team.id,
    awayId: order[order.length - 1 - slot].id,
  }));
}

function pairKey({ homeId, awayId }: VenuePair) {
  return [homeId, awayId].sort().join('\0');
}

function bestRound(
  rounds: readonly VenuePair[][],
  counts: ReadonlyMap<string, number>,
  divisions: ReadonlyMap<string, string>,
) {
  const score = (round: readonly VenuePair[]) =>
    round.reduce((total, pair) => {
      const weight = divisions.get(pair.homeId) === divisions.get(pair.awayId) ? 2 : 1;
      return total + weight / (1 + (counts.get(pairKey(pair)) ?? 0));
    }, 0);
  return rounds.reduce((best, candidate) => (score(candidate) > score(best) ? candidate : best));
}
