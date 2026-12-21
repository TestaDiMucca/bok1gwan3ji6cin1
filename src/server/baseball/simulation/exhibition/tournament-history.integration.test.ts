import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { tournamentGameScore, tournamentMomentum } from './tournament.ts';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { projectPlayoffs } from '#simulation/league/postseason/playoff-bracket';
import { seasonFormat } from '#simulation/league/season-format';

it('freezes the latest final tournament appearance and ignores games still playing', () => {
  const box = createScorecard(exhibitionFixture, 3).boxScore();
  const playerId = exhibitionFixture.away.lineup[0].id;
  const snapshot = (hits: number) => ({
    ...exhibitionFixture,
    status: 'final' as const,
    result: {
      ...box,
      away: {
        ...box.away,
        batting: box.away.batting.map((line) =>
          line.playerId === playerId ? { ...line, atBats: 1, hits } : line,
        ),
      },
      plays: [],
    },
  });

  const games = new Map([
    ['first', { playback: { snapshot: () => snapshot(1) } }],
    ['second', { playback: { snapshot: () => snapshot(0) } }],
    ['live', { playback: { snapshot: () => ({ status: 'playing' }) } }],
  ]) as unknown as Parameters<typeof tournamentMomentum>[0];
  expect(tournamentMomentum(games)[playerId]).toMatchObject({
    gameId: 'second',
    battingHit: false,
  });
});

it.each([
  { losingSide: 'away' as const, awayRuns: 5, homeRuns: 5 },
  { losingSide: 'home' as const, awayRuns: 2, homeRuns: 10 },
])('uses the forfeiting side to award playoff wins', ({ losingSide, awayRuns, homeRuns }) => {
  const playback = createPlayback({
    fixture: exhibitionFixture,
    pitchers: {
      away: [{ kind: 'fastball', velocity: 75 }],
      home: [{ kind: 'fastball', velocity: 75 }],
    },
    tuning: leagueTuningProfiles[currentSeasonEngine.tuningProfile],
    ...currentSeasonEngine,
    pregameForfeit: { losingSide, inning: 1, stage: 'pregame', countsStats: false },
  });
  const snapshot = playback.snapshot();
  if (snapshot.status !== 'final') throw new Error('Expected forfeit');
  const score = tournamentGameScore({
    ...snapshot,
    result: {
      ...snapshot.result,
      away: { ...snapshot.result.away, runs: awayRuns },
      home: { ...snapshot.result.home, runs: homeRuns },
    },
  });
  expect(score).toMatchObject({
    forfeitingSide: losingSide,
    away: { runs: awayRuns, innings: snapshot.result.away.innings },
    home: { runs: homeRuns, innings: snapshot.result.home.innings },
  });
  const away = { ...exhibitionFixture.away, location: 'Away' };
  const home = { ...exhibitionFixture.home, location: 'Home' };
  const seeds = [
    { team: home, seed: 1, berth: 'exhibition' as const },
    { team: away, seed: 2, berth: 'exhibition' as const },
  ];
  const bracket = projectPlayoffs(seeds, seasonFormat('short'), [
    {
      id: 'final-1',
      seriesId: 'final',
      gameNumber: 1,
      slate: 1,
      away,
      home,
      status: score,
    },
  ]).bracket;
  expect(bracket.series[0].wins).toEqual(
    losingSide === 'away' ? { higher: 1, lower: 0 } : { higher: 0, lower: 1 },
  );
});
