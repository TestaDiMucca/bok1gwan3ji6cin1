import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeInterleague } from '#server/baseball/league/repository';
import { calculateTeamForm, readTeamForm, refreshTeamForm } from './team-form.ts';
import { readRecords } from './stats-repository.ts';

it('uses both regular calendars, caps L10 and keeps a longer streak intact', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 81, preset: 'full' });
  const shared = db
    .prepare(
      `SELECT id,slate,away_team_id AS away, home_team_id AS home, season_id AS homeSeason
    FROM scheduled_games WHERE away_season_id='continental-1' ORDER BY slate DESC LIMIT 1`,
    )
    .get()!;
  const own = db
    .prepare(
      `SELECT id, home_team_id AS home FROM scheduled_games WHERE season_id='continental-1' AND away_season_id IS NULL
    AND slate<? AND (away_team_id=? OR home_team_id=?) ORDER BY slate DESC LIMIT 13`,
    )
    .all(shared.slate, shared.away, shared.away);
  const run =
    db.prepare(`INSERT INTO league_game_runs (game_id,inputs,snapshot,cursor,status,inning,batting,
    away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?, '{}', '{}', 0, ?, 9, 'home', ?, ?, 1, 1, 0, 0)`);
  const result =
    db.prepare(`INSERT INTO league_game_results (game_id,completed_at,box_score,home_runs_by_batter,detail_retained)
    VALUES (?,0,'{}','{}',0)`);
  run.run(shared.id, 'final', 3, 1);
  result.run(shared.id);
  for (const [index, game] of own.entries()) {
    const homeWon = (game.home === shared.away) !== (index === 11);
    run.run(game.id, index === 12 ? 'live' : 'final', homeWon ? 1 : 3, homeWon ? 3 : 1);
    if (index !== 12) result.run(game.id);
  }
  refreshTeamForm(db, 'continental-1');
  refreshTeamForm(db, String(shared.homeSeason));
  expect(
    readTeamForm(db, 'continental-1').find(({ teamId }) => teamId === shared.away),
  ).toMatchObject({
    wins: 12,
    losses: 1,
    lastTen: { wins: 10, losses: 0 },
    streak: { winning: true, games: 12 },
    runDifferential: 22,
  });
  expect(readTeamForm(db, String(shared.homeSeason))).toEqual([
    {
      teamId: shared.home,
      wins: 0,
      losses: 1,
      lastTen: { wins: 0, losses: 1 },
      streak: { winning: false, games: 1 },
      runDifferential: -2,
      earnedRuns: 3,
    },
  ]);
  db.prepare("UPDATE scheduled_games SET phase='postseason' WHERE id=?").run(own[0].id);
  refreshTeamForm(db, 'continental-1');
  expect(
    readTeamForm(db, 'continental-1').find(({ teamId }) => teamId === shared.away)?.streak.games,
  ).toBe(11);
  expect(readTeamForm(db, 'continental-1')).toEqual(
    expect.arrayContaining(calculateTeamForm(db, 'continental-1')),
  );
  for (const season of ['continental-1', String(shared.homeSeason)]) {
    const expected = db
      .prepare(
        'SELECT teamId,wins,losses,runsFor,runsAgainst FROM regular_team_records WHERE seasonId=?',
      )
      .all(season);
    expect([...readRecords(db, season).values()]).toEqual(expect.arrayContaining(expected));
    expect(readRecords(db, season).size).toBe(expected.length);
  }
});
