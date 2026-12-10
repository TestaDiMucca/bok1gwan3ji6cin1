import { describe, expect, it } from 'vitest';
import {
  generateInterleagueSchedule,
  type InterleagueClubGroup,
  type InterleagueGame,
} from './interleague-schedule.ts';

function league(leagueId: string, size: number): InterleagueClubGroup {
  return {
    leagueId,
    divisions: ['north', 'south'].map((id) => ({
      id,
      name: id,
      teams: Array.from({ length: size }, (_, index) => {
        const team = `${leagueId}-${id}-${index}`;
        return { id: team, name: team, abbreviation: team, location: team };
      }),
    })),
  };
}

const atlantic = league('continental', 5);
const coastal = league('coastal', 6);
const sharedGames = (games: readonly InterleagueGame[]) =>
  games.filter(({ awayLeagueId, homeLeagueId }) => awayLeagueId !== homeLeagueId);

describe('paired regular season', () => {
  it.each([0, 81, 4294967295])(
    'aligns both calendars with 360 shared games for seed %i',
    (seed) => {
      const games = generateInterleagueSchedule([atlantic, coastal], seed);
      const shared = sharedGames(games);
      expect(games).toHaveLength(1782);
      expect(shared).toHaveLength(360);
      expect(generateInterleagueSchedule([coastal, atlantic], seed)).toEqual(games);

      for (let index = 0; index < games.length; index += 33) {
        const [first, second, third] = [0, 1, 2].map((offset) =>
          games
            .slice(index + offset * 11, index + (offset + 1) * 11)
            .map(({ awayId, homeId, slot }) => ({ awayId, homeId, slot })),
        );
        expect(new Set(first.flatMap(({ homeId, awayId }) => [homeId, awayId])).size).toBe(22);
        expect(first).toEqual(second);
        expect(first).toEqual(third);
      }

      for (const [clubs, opponentCount] of [
        [atlantic, 6],
        [coastal, 5],
      ] as const) {
        const calendar = games.filter(
          ({ awayLeagueId, homeLeagueId }) =>
            awayLeagueId === clubs.leagueId || homeLeagueId === clubs.leagueId,
        );
        expect(sharedGames(calendar)).toEqual(shared);
        for (const { id } of clubs.divisions.flatMap(({ teams }) => teams)) {
          const home = calendar.filter(({ homeId }) => homeId === id);
          const away = calendar.filter(({ awayId }) => awayId === id);
          expect(home).toHaveLength(81);
          expect(away).toHaveLength(81);
          expect(new Set([...home, ...away].map(({ slate }) => slate)).size).toBe(162);
          const sharedHome = sharedGames(home);
          const sharedAway = sharedGames(away);
          const opponents = new Set(sharedHome.map(({ awayId }) => awayId));
          expect(opponents.size).toBe(opponentCount);
          expect(sharedHome).toHaveLength(opponentCount * 3);
          expect(sharedAway).toHaveLength(opponentCount * 3);
          for (const opponent of opponents) {
            expect(sharedHome.filter(({ awayId }) => awayId === opponent)).toHaveLength(3);
            expect(sharedAway.filter(({ homeId }) => homeId === opponent)).toHaveLength(3);
          }
        }
      }
    },
  );

  it('lets the season seed change the selection of opponents', () => {
    const opponents = (seed: number) =>
      new Set(
        sharedGames(generateInterleagueSchedule([atlantic, coastal], seed))
          .filter(({ homeId }) => homeId === 'continental-north-0')
          .map(({ awayId }) => awayId),
      );
    expect(opponents(81)).not.toEqual(opponents(82));
    expect(() => generateInterleagueSchedule([atlantic, league('invalid', 5)], 81)).toThrow(
      'ten- and twelve-club',
    );
  });
});

it.each([4, 6, 12])('schedules matching one-division leagues with %i clubs', (size) => {
  const island = (id: string): InterleagueClubGroup => ({
    leagueId: id,
    divisions: [
      {
        id: `${id}-d`,
        name: 'Isles',
        teams: Array.from({ length: size }, (_, index) => ({
          id: `${id}-${index}`,
          name: `${id}-${index}`,
          abbreviation: `${id}-${index}`,
          location: 'City',
        })),
      },
    ],
  });
  const first = island('first'),
    second = island('second');
  const games = generateInterleagueSchedule([first, second], 23);
  expect(generateInterleagueSchedule([second, first], 23)).toEqual(games);
  expect(games).toHaveLength(size * 162);
  for (const team of [...first.divisions[0].teams, ...second.divisions[0].teams]) {
    const appearances = games.filter((game) => game.homeId === team.id || game.awayId === team.id);
    expect(appearances).toHaveLength(162);
    expect(appearances.filter((game) => game.homeId === team.id)).toHaveLength(81);
    expect(appearances.filter((game) => game.awayLeagueId !== game.homeLeagueId)).toHaveLength(36);
    expect(new Set(appearances.map((game) => game.slate)).size).toBe(162);
  }
  expect(() =>
    generateInterleagueSchedule(
      [
        first,
        {
          ...island('bad'),
          divisions: [
            {
              ...island('bad').divisions[0],
              teams: island('bad').divisions[0].teams.slice(0, size - 1),
            },
          ],
        },
      ],
      23,
    ),
  ).toThrow();
});
