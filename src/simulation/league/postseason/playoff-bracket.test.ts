import { describe, expect, it } from 'vitest';
import type { TeamLineScore } from '#models/game-result';
import type { PlayoffGame, PlayoffMatchup, PlayoffSeed } from '#models/league/playoffs';
import { projectPlayoffs } from './playoff-bracket.ts';
import { seasonFormat } from '#simulation/league/season-format';

const seeds: PlayoffSeed[] = [1, 2, 3, 4].map((seed) => ({
  seed,
  team: {
    id: `club-${seed}`,
    name: `Club ${seed}`,
    abbreviation: `C${seed}`,
    location: `City ${seed}`,
  },
  berth: seed <= 2 ? 'division' : 'wildCard',
}));

function schedule(matchup: PlayoffMatchup, slate: number): PlayoffGame {
  return { ...matchup, id: `${matchup.seriesId}-${matchup.gameNumber}`, slate };
}

function line(runs: number): TeamLineScore {
  return { runs, hits: runs + 3, errors: 0, innings: [runs] };
}

function finish(game: PlayoffGame, winningSeed: number): PlayoffGame {
  const homeWins = game.home.id === `club-${winningSeed}`;
  return {
    ...game,
    status: {
      state: 'final',
      inning: 9,
      batting: 'home',
      away: line(homeWins ? 2 : 3),
      home: line(homeWins ? 3 : 2),
    },
  };
}

describe('four-team playoff bracket', () => {
  it('starts both semifinals together and waits for the entire slate before suggesting more games', () => {
    const format = seasonFormat('full');
    const opening = projectPlayoffs([...seeds].reverse(), format, []);
    expect(opening.bracket.seeds).toEqual(seeds);
    expect(opening.nextGames.map(({ away, home }) => [away.id, home.id])).toEqual([
      ['club-4', 'club-1'],
      ['club-3', 'club-2'],
    ]);
    const first = finish(schedule(opening.nextGames[0], 163), 1);
    const second = schedule(opening.nextGames[1], 163);
    const ongoing = projectPlayoffs(seeds, format, [first, second]);
    expect(ongoing.nextGames).toEqual([]);
    expect(ongoing.bracket.series[0].wins).toEqual({ higher: 1, lower: 0 });
    expect(ongoing.bracket.series[1].wins).toEqual({ higher: 0, lower: 0 });
  });

  it('uses short-series semifinal home field and drops a clinched series from future slates', () => {
    const format = seasonFormat('full');
    const opening = projectPlayoffs(seeds, format, []);
    const games = opening.nextGames.map((matchup, index) =>
      finish(schedule(matchup, 163), index + 1),
    );
    const secondSlate = projectPlayoffs(seeds, format, games);
    expect(secondSlate.nextGames.map(({ gameNumber, home }) => [gameNumber, home.id])).toEqual([
      [2, 'club-1'],
      [2, 'club-2'],
    ]);
    games.push(
      ...secondSlate.nextGames.map((matchup, index) =>
        finish(schedule(matchup, 164), index === 0 ? 1 : 3),
      ),
    );

    const thirdSlate = projectPlayoffs(seeds, format, games);
    expect(thirdSlate.bracket.series[0].winner).toEqual(seeds[0]);
    expect(thirdSlate.nextGames).toEqual([
      { seriesId: 'semifinal-2', gameNumber: 3, home: seeds[1].team, away: seeds[2].team },
    ]);
    expect(thirdSlate.bracket.series[2].higher).toBeUndefined();
    expect(thirdSlate.bracket.series[2].games).toEqual([]);
  });

  it.each([
    { preset: 'short', hosts: [2, 4, 2], finalWins: [4, 2, 4] },
    { preset: 'full', hosts: [2, 2, 4, 4, 2], finalWins: [4, 2, 4, 2, 4] },
  ] as const)(
    'uses the $preset final home schedule and publishes the champion after a deciding game',
    ({ preset, hosts, finalWins }) => {
      const format = seasonFormat(preset);
      const games: PlayoffGame[] = [];
      let slate = 1;
      for (let number = 1; number <= Math.ceil(format.semifinalGames / 2); number++) {
        const { nextGames } = projectPlayoffs(seeds, format, games);
        games.push(
          ...nextGames.map((matchup, index) =>
            finish(schedule(matchup, slate), index === 0 ? 4 : 2),
          ),
        );
        slate++;
      }
      for (const [index, host] of hosts.entries()) {
        const { bracket, nextGames } = projectPlayoffs(seeds, format, games);
        expect(bracket.champion).toBeUndefined();
        expect(nextGames).toHaveLength(1);
        const [matchup] = nextGames;
        expect(matchup).toMatchObject({
          seriesId: 'final',
          gameNumber: index + 1,
          home: { id: `club-${host}` },
        });
        games.push(finish(schedule(matchup, slate), finalWins[index]));
        slate++;
      }

      const complete = projectPlayoffs(seeds, format, [...games].reverse());
      expect(complete.bracket.champion).toEqual(seeds[3].team);
      expect(complete.bracket.series[2].games.map(({ gameNumber }) => gameNumber)).toEqual(
        hosts.map((_, index) => index + 1),
      );
      expect(complete.nextGames).toEqual([]);
    },
  );

  it('does not publish an unneeded deciding game after a sweep', () => {
    const format = seasonFormat('short');
    const opening = projectPlayoffs(seeds, format, []);
    const games = opening.nextGames.map((matchup, index) =>
      finish(schedule(matchup, 7), index + 1),
    );
    for (const slate of [8, 9]) {
      const { nextGames } = projectPlayoffs(seeds, format, games);
      games.push(finish(schedule(nextGames[0], slate), 1));
    }
    const complete = projectPlayoffs(seeds, format, games);
    expect(complete.bracket.champion).toEqual(seeds[0].team);
    expect(complete.bracket.series[2].games).toHaveLength(2);
    expect(complete.nextGames).toEqual([]);
  });
});

it('runs a two-club final best of three and resumes until a champion is decided', () => {
  const format = { ...seasonFormat('full'), teams: 2 as const, finalGames: 3 };
  const opening = projectPlayoffs(seeds.slice(0, 2), format, []);
  expect(opening.bracket.series).toHaveLength(1);
  expect(opening.nextGames).toMatchObject([
    { seriesId: 'final', gameNumber: 1, home: { id: 'club-1' }, away: { id: 'club-2' } },
  ]);
  const first = finish(schedule(opening.nextGames[0], 163), 2);
  const middle = projectPlayoffs(seeds.slice(0, 2), format, [first]);
  expect(middle.nextGames).toMatchObject([{ gameNumber: 2, home: { id: 'club-2' } }]);
  const second = finish(schedule(middle.nextGames[0], 164), 1);
  const deciding = projectPlayoffs(seeds.slice(0, 2), format, [first, second]);
  expect(deciding.nextGames).toMatchObject([{ gameNumber: 3, home: { id: 'club-1' } }]);
  const third = finish(schedule(deciding.nextGames[0], 165), 1);
  const finished = projectPlayoffs(seeds.slice(0, 2), format, [first, second, third]);
  expect(finished.bracket.champion?.id).toBe('club-1');
  expect(finished.nextGames).toEqual([]);
  const sweep = finish(schedule(middle.nextGames[0], 164), 2);
  expect(projectPlayoffs(seeds.slice(0, 2), format, [first, sweep])).toMatchObject({
    bracket: { champion: { id: 'club-2' } },
    nextGames: [],
  });
});

it('advances an eight-club bracket one round at a time with high seeds meeting low seeds', () => {
  const eight = Array.from({ length: 8 }, (_, index): PlayoffSeed => ({
    ...seeds[0],
    seed: index + 1,
    team: { ...seeds[0].team, id: `club-${index + 1}` },
  }));
  const format = { ...seasonFormat('short'), teams: 8 as const };
  const games: PlayoffGame[] = [];
  const rounds: string[][] = [];
  for (let slate = 1; ; slate++) {
    const { nextGames, bracket } = projectPlayoffs(eight, format, games);
    if (nextGames.length === 0) {
      expect(bracket.champion?.id).toBe('club-1');
      break;
    }
    rounds.push(nextGames.map(({ seriesId }) => seriesId));
    games.push(
      ...nextGames.map((matchup) =>
        finish(
          schedule(matchup, slate),
          Number(
            [matchup.home.id, matchup.away.id]
              .map((id) => id.slice(5))
              .sort((a, b) => Number(a) - Number(b))[0],
          ),
        ),
      ),
    );
  }
  expect(rounds.map((round) => round.length)).toEqual([4, 2, 1, 1]);
  expect(rounds[0]).toEqual([
    'quarterfinal-1',
    'quarterfinal-2',
    'quarterfinal-3',
    'quarterfinal-4',
  ]);
});
