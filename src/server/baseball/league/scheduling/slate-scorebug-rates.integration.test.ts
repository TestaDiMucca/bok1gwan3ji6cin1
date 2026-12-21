import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import type { ExhibitionSnapshot } from '#models/exhibition';
import { slateScorebugRates } from './slate-scorebug-rates.ts';

it('combines season stints with the live box using the batting and pitching seasons', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 80, preset: 'short' });
  const teams = db.prepare('SELECT id FROM teams ORDER BY id LIMIT 2').all();
  const batter = exhibitionFixture.away.lineup[0];
  const pitcher = exhibitionFixture.home.startingPitcher;
  const insert = db.prepare(`INSERT INTO stats_player_totals
    (season_id,phase,team_id,player_id,batting,pitching,batting_missing,pitching_missing)
    VALUES (?,'regular',?,?,?,?,'{}',?)`);
  insert.run('continental-1', String(teams[0].id), batter.id, '{"h":2,"ab":8}', '{}', '{}');
  insert.run('continental-1', String(teams[1].id), batter.id, '{"h":1,"ab":4}', '{}', '{}');
  insert.run('continental-1', String(teams[0].id), pitcher.id, '{}', '{"outs":9,"er":1}', '{}');
  const box = createScorecard(exhibitionFixture, 3).boxScore();
  const game: Extract<ExhibitionSnapshot, { status: 'playing' }> = {
    ...exhibitionFixture,
    status: 'playing',
    boxScore: {
      ...box,
      away: {
        ...box.away,
        batting: [
          {
            playerId: batter.id,
            atBats: 2,
            hits: 1,
            runs: 0,
            runsBattedIn: 0,
            walks: 0,
            strikeouts: 0,
          },
        ],
      },
      home: {
        ...box.home,
        pitchingAppearances: [
          {
            playerId: pitcher.id,
            started: true,
            outs: 3,
            hits: 1,
            runs: 1,
            walks: 0,
            strikeouts: 0,
            pitches: 12,
            details: {
              earnedRuns: 1,
              strikes: 8,
              battersFaced: 4,
              homeRunsAllowed: 0,
              groundOuts: 0,
              airOuts: 0,
            },
          },
        ],
      },
    },
    lineScore: box,
    position: {
      inning: 1,
      batting: 'away',
      batterId: batter.id,
      count: { balls: 0, strikes: 0 },
      outs: 0,
      bases: [null, null, null],
      runs: { away: 0, home: 0 },
    },
    latest: null,
    lastBallInPlay: null,
    recentPlays: [],
    atBat: { batterId: batter.id, pitches: [] },
  };
  const row = { homeSeasonId: 'continental-1', awaySeasonId: null, phase: 'regular' };
  expect(slateScorebugRates(db, row, game, batter, pitcher)).toEqual({
    [batter.id]: { batting: { hits: 4, atBats: 14 } },
    [pitcher.id]: { pitching: { outs: 12, earnedRuns: 2 } },
  });
  db.prepare('UPDATE stats_player_totals SET pitching_missing=? WHERE player_id=?').run(
    '{"er":1}',
    pitcher.id,
  );
  expect(
    slateScorebugRates(db, row, game, batter, pitcher)[pitcher.id]?.pitching?.earnedRuns,
  ).toBeNull();
});
