import { randomFor, sampleDistinct } from '#helpers/generation/selection';
import type { InterleagueClubGroup } from '#simulation/league/interleague-schedule';
import { expandSeries, interleaveSeries, type VenuePair } from '#simulation/league/series-schedule';

/** Paired leagues play 126 local and 36 interleague games per club. */
export function singleDivisionInterleague(
  leagues: readonly [InterleagueClubGroup, InterleagueClubGroup],
  seed: number,
) {
  const clubs = leagues.map((league) =>
    sampleDistinct(
      league.divisions[0].teams.map(({ id }) => id),
      league.divisions[0].teams.length,
      randomFor(seed, `single-division-interleague/${league.leagueId}`),
    ),
  );
  const size = clubs[0].length;
  const local = Array.from({ length: 21 }, (_, round) =>
    clubs.flatMap((teams) => {
      const rotating = teams.slice(1);
      const shift = round % rotating.length;
      const order = [teams[0], ...rotating.slice(shift), ...rotating.slice(0, shift)];
      return order
        .slice(0, size / 2)
        .map((homeId, index) => ({ homeId, awayId: order[size - 1 - index] }));
    }),
  );
  const shared = Array.from({ length: 6 }, (_, round) =>
    clubs[0].map((homeId, index) => ({
      homeId,
      awayId: clubs[1][(index + round) % size],
    })),
  );
  const mirror = (rounds: VenuePair[][]) => [
    ...rounds,
    ...rounds.map((round) =>
      round.map(({ homeId, awayId }) => ({ homeId: awayId, awayId: homeId })),
    ),
  ];
  return expandSeries(interleaveSeries(mirror(local), mirror(shared)));
}
