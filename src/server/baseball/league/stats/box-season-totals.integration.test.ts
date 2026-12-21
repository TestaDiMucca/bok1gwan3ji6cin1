import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createBoxSeasonReader } from './box-season-totals.ts';
import { initializeLeague } from '#server/baseball/league/repository';

it('returns earlier season totals for unused reserves in a live game', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const club = String(
    db.prepare('SELECT home_team_id FROM scheduled_games ORDER BY slate,slot LIMIT 1').get()
      ?.home_team_id,
  );
  const games = db
    .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? ORDER BY slate LIMIT 2')
    .all(club)
    .map(({ id }) => String(id));
  const bench = { id: 'reserve-b', name: 'Reserve Batter', position: 'C' as const };
  const relief = {
    id: 'reserve-p',
    name: 'Reserve Pitcher',
    throws: 'right' as const,
    repertoire: exhibitionPitching.home,
    workloadRole: 'short' as const,
  };
  const fixture = {
    ...exhibitionFixture,
    home: { ...exhibitionFixture.home, id: club, available: { bench: [bench], relief: [relief] } },
  };
  const base = createScorecard(fixture, 3).boxScore();
  const previous = {
    ...base,
    home: {
      ...base.home,
      batting: [
        ...base.home.batting,
        {
          playerId: bench.id,
          atBats: 4,
          hits: 2,
          runs: 0,
          runsBattedIn: 1,
          walks: 0,
          strikeouts: 1,
        },
      ],
      pitchingAppearances: [
        ...base.home.pitchingAppearances!,
        {
          playerId: relief.id,
          started: false,
          outs: 3,
          hits: 1,
          runs: 0,
          walks: 0,
          strikeouts: 2,
          pitches: 12,
          details: {
            earnedRuns: 0,
            strikes: 8,
            battersFaced: 4,
            homeRunsAllowed: 0,
            groundOuts: 1,
            airOuts: 0,
          },
        },
      ],
    },
  };
  const insert =
    db.prepare(`INSERT INTO league_game_runs (game_id,inputs,snapshot,cursor,status,inning,batting,
    away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,?,'{}',0,'final',9,'home',0,0,0,0,0,0)`);
  for (const id of games) insert.run(id, JSON.stringify({ engine: 3, fixture }));
  db.prepare(
    `INSERT INTO league_game_results (game_id,completed_at,box_score,home_runs_by_batter,detail_retained)
    VALUES (?,0,?,'{}',1)`,
  ).run(games[0], JSON.stringify(previous));
  db.prepare('UPDATE league_game_results SET pitching_decisions=? WHERE game_id=?').run(
    JSON.stringify({
      winningPitcherId: fixture.home.startingPitcher.id,
      losingPitcherId: fixture.away.startingPitcher.id,
      savePitcherId: relief.id,
      holdPitcherIds: [],
    }),
    games[0],
  );
  const snapshot: Extract<ExhibitionSnapshot, { status: 'playing' }> = {
    ...fixture,
    status: 'playing',
    boxScore: base,
    lineScore: base,
    position: {
      inning: 1,
      batting: 'away',
      batterId: fixture.away.lineup[0].id,
      count: { balls: 0, strikes: 0 },
      outs: 0,
      bases: [null, null, null],
      runs: { away: 0, home: 0 },
    },
    latest: null,
    lastBallInPlay: null,
    recentPlays: [],
    atBat: { batterId: fixture.away.lineup[0].id, pitches: [] },
  };
  const totals = createBoxSeasonReader(db)(games[1], snapshot).seasonBox!;
  expect(totals[bench.id].batting).toMatchObject({ atBats: 4, hits: 2, runsBattedIn: 1 });
  expect(totals[relief.id].pitching).toMatchObject({ outs: 3, earnedRuns: 0, strikeouts: 2 });
  expect(totals[relief.id].pitchingRecord).toMatchObject({ saves: 1, wins: 0, losses: 0 });
});
